package billing

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"infinite-canvas/backend/internal/observability"
)

// Client talks to the main-site points ledger. It stays disabled unless
// CANVAS_BILLING_SECRET is explicitly configured.
type Client struct {
	baseURL string
	secret  string
	http    *http.Client

	balanceMu    sync.Mutex
	balanceCache map[string]cachedBillingBalance
	balanceCalls map[string]*billingBalanceCall
}

const (
	billingBalanceFreshTTL = 15 * time.Second
	billingBalanceStaleTTL = 5 * time.Minute
)

type cachedBillingBalance struct {
	value     BillingBalance
	fetchedAt time.Time
}

type billingBalanceCall struct {
	done  chan struct{}
	value BillingBalance
	err   error
}

// TaskSnapshot is the AICYLD billing view of an upstream task. Keeping this
// separate from model.Task prevents hosted billing fields from changing the
// upstream persistence contract.
type TaskSnapshot struct {
	ID                string
	ProjectID         string
	RouteRun          int
	Type              string
	Operation         string
	Provider          string
	Model             string
	Prompt            string
	InputJSON         string
	ClientOperationID string
	BillingHoldID     string
	ManagedToolFacts  *ManagedToolFacts
}

// ManagedToolFacts is a dedicated pricing contract for RunningHub canvas
// media tools. It deliberately stays separate from generic billing Facts and
// SettlementFacts; the server freezes its quote in the normal billing hold.
type ManagedToolFacts struct {
	Operation        string `json:"operation"`
	ModelKey         string `json:"modelKey"`
	DisplayName      string `json:"displayName,omitempty"`
	SourceDurationMs int64  `json:"sourceDurationMs,omitempty"`
	SourceWidth      int    `json:"sourceWidth,omitempty"`
	SourceHeight     int    `json:"sourceHeight,omitempty"`
	Scale            int    `json:"scale,omitempty"`
	EnhancementModel string `json:"enhancementModel,omitempty"`
}

type BillingQuote struct {
	Enabled          bool           `json:"enabled"`
	Points           int            `json:"points"`
	ModelKey         string         `json:"modelKey,omitempty"`
	DisplayName      string         `json:"displayName,omitempty"`
	RuleID           string         `json:"ruleId,omitempty"`
	RuleVersion      int            `json:"ruleVersion,omitempty"`
	Balance          int            `json:"balance"`
	EstimatedCostCNY float64        `json:"estimatedCostCny,omitempty"`
	PointValueYuan   float64        `json:"pointValueYuan,omitempty"`
	Breakdown        map[string]any `json:"breakdown,omitempty"`
}

type BillingReservation struct {
	Enabled bool   `json:"enabled"`
	HoldID  string `json:"holdId,omitempty"`
	Points  int    `json:"points"`
	Balance int    `json:"balance"`
	Status  string `json:"status,omitempty"`
}

type BillingBalance struct {
	Enabled bool `json:"enabled"`
	Balance int  `json:"balance"`
	Stale   bool `json:"stale,omitempty"`
}

type BillingSettlement struct {
	Status         string `json:"status,omitempty"`
	ChargedPoints  int    `json:"chargedPoints"`
	RefundedPoints int    `json:"refundedPoints"`
	Pending        bool   `json:"pending,omitempty"`
}

func NewFromEnv() *Client {
	secret := strings.TrimSpace(os.Getenv("CANVAS_BILLING_SECRET"))
	baseURL := strings.TrimRight(strings.TrimSpace(os.Getenv("CANVAS_BILLING_URL")), "/")
	if baseURL == "" {
		baseURL = "http://127.0.0.1:3001"
	}
	return &Client{baseURL: baseURL, secret: secret, http: &http.Client{Timeout: 12 * time.Second}}
}

func (c *Client) Enabled() bool { return c != nil && c.secret != "" }

type apiError struct {
	Status  int
	Code    string
	Message string
}

func (e *apiError) Error() string { return e.Message }

func IsInsufficient(err error) bool {
	var target *apiError
	return errors.As(err, &target) && target.Code == "POINTS_INSUFFICIENT"
}

func IsRuleMissing(err error) bool {
	var target *apiError
	return errors.As(err, &target) && target.Code == "BILLING_RULE_MISSING"
}

func (c *Client) Quote(ctx context.Context, userID string, task *TaskSnapshot) (*BillingQuote, error) {
	if !c.Enabled() || task == nil || !Billable(task) {
		return &BillingQuote{Enabled: false}, nil
	}
	if task.ManagedToolFacts != nil {
		return c.QuoteManagedTool(ctx, userID, *task.ManagedToolFacts)
	}
	body := map[string]any{"userId": mainUserID(userID), "facts": Facts(task)}
	var quote BillingQuote
	if err := c.post(ctx, "/quote", body, &quote); err != nil {
		return nil, err
	}
	return &quote, nil
}

func (c *Client) Balance(ctx context.Context, userID string) (*BillingBalance, error) {
	if !c.Enabled() {
		return &BillingBalance{Enabled: false}, nil
	}
	userID = mainUserID(userID)
	observability.Inc("balance_cache.requests")
	now := time.Now()
	c.balanceMu.Lock()
	if cached, ok := c.balanceCache[userID]; ok && now.Sub(cached.fetchedAt) < billingBalanceFreshTTL {
		observability.Inc("balance_cache.fresh_hits")
		c.balanceMu.Unlock()
		return cloneBillingBalance(cached.value), nil
	}
	if call := c.balanceCalls[userID]; call != nil {
		observability.Inc("balance_cache.flight_joins")
		c.balanceMu.Unlock()
		select {
		case <-call.done:
			return cloneBillingBalance(call.value), call.err
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	if c.balanceCache == nil {
		c.balanceCache = make(map[string]cachedBillingBalance)
	}
	if c.balanceCalls == nil {
		c.balanceCalls = make(map[string]*billingBalanceCall)
	}
	call := &billingBalanceCall{done: make(chan struct{})}
	c.balanceCalls[userID] = call
	c.balanceMu.Unlock()

	body := map[string]any{"userId": userID}
	var balance BillingBalance
	observability.Inc("balance_cache.ledger_fetches")
	call.err = c.post(ctx, "/balance", body, &balance)

	c.balanceMu.Lock()
	if call.err == nil {
		balance.Stale = false
		call.value = balance
		c.balanceCache[userID] = cachedBillingBalance{value: balance, fetchedAt: time.Now()}
	} else if cached, ok := c.balanceCache[userID]; ok && time.Since(cached.fetchedAt) < billingBalanceStaleTTL {
		observability.Inc("balance_cache.stale_fallbacks")
		call.value = cached.value
		call.value.Stale = true
		call.err = nil
	}
	delete(c.balanceCalls, userID)
	close(call.done)
	c.balanceMu.Unlock()
	return cloneBillingBalance(call.value), call.err
}

func cloneBillingBalance(value BillingBalance) *BillingBalance {
	copy := value
	return &copy
}

// PointsWallet fetches the user's points wallet through the main-site internal auth boundary.
func (c *Client) PointsWallet(ctx context.Context, userID string) (json.RawMessage, error) {
	return c.mainRequest(ctx, http.MethodGet, "/api/points/wallet", userID, nil)
}

func (c *Client) PointsLedger(ctx context.Context, userID, rawQuery string) (json.RawMessage, error) {
	path := "/api/points/ledger"
	if rawQuery != "" {
		path += "?" + rawQuery
	}
	return c.mainRequest(ctx, http.MethodGet, path, userID, nil)
}

func (c *Client) PointsSummary(ctx context.Context, userID string) (json.RawMessage, error) {
	return c.mainRequest(ctx, http.MethodGet, "/api/points/summary", userID, nil)
}

func (c *Client) PointsPlans(ctx context.Context, userID string) (json.RawMessage, error) {
	return c.mainRequest(ctx, http.MethodGet, "/api/points/plans", userID, nil)
}

func (c *Client) GetPointsOrder(ctx context.Context, userID, orderID string) (json.RawMessage, error) {
	return c.mainRequest(ctx, http.MethodGet, "/api/points/order/"+url.PathEscape(orderID), userID, nil)
}

func (c *Client) CreatePointsOrder(ctx context.Context, userID string, body any) (json.RawMessage, error) {
	return c.mainRequest(ctx, http.MethodPost, "/api/points/order", userID, body)
}

func (c *Client) CreatePointsWxpay(ctx context.Context, userID, orderID string) (json.RawMessage, error) {
	return c.mainRequest(ctx, http.MethodPost, "/api/payments/wxpay/create", userID, map[string]any{"type": "points", "id": orderID})
}

func (c *Client) CreatePointsAlipayQr(ctx context.Context, userID, orderID string) (json.RawMessage, error) {
	// Use the signed page-pay URL because some production merchants do not have
	// Alipay's precreate (face-to-face payment) product enabled. The resulting
	// URL is still rendered as a QR code and settled through the same callback.
	return c.mainRequest(ctx, http.MethodPost, "/api/payments/alipay/page", userID, map[string]any{"businessType": "points_order", "businessId": orderID})
}

func (c *Client) QueryPointsWxpay(ctx context.Context, userID, outTradeNo string) (json.RawMessage, error) {
	return c.mainRequest(ctx, http.MethodGet, "/api/payments/wxpay/query/"+url.PathEscape(outTradeNo), userID, nil)
}

func (c *Client) QueryPointsAlipay(ctx context.Context, userID, outTradeNo string) (json.RawMessage, error) {
	return c.mainRequest(ctx, http.MethodGet, "/api/payments/alipay/status?outTradeNo="+url.QueryEscape(outTradeNo), userID, nil)
}

func (c *Client) GenerateQR(ctx context.Context, value string) (json.RawMessage, error) {
	return c.mainRequest(ctx, http.MethodPost, "/api/internal/canvas-billing/qr", "", map[string]any{"value": value})
}

func (c *Client) mainRequest(ctx context.Context, method, path, userID string, body any) (json.RawMessage, error) {
	if !c.Enabled() {
		return nil, errors.New("主站积分服务未配置")
	}
	var reader *bytes.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			return nil, err
		}
		reader = bytes.NewReader(raw)
	} else {
		reader = bytes.NewReader(nil)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.baseURL+path, reader)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("x-canvas-billing-secret", c.secret)
	if uid := mainUserID(userID); uid != "" {
		req.Header.Set("x-canvas-user-id", uid)
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, fmt.Errorf("主站积分服务不可用：%w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		var envelope struct {
			Error string `json:"error"`
			Code  string `json:"code"`
		}
		_ = json.NewDecoder(resp.Body).Decode(&envelope)
		if envelope.Error == "" {
			envelope.Error = "主站积分请求失败"
		}
		return nil, &apiError{Status: resp.StatusCode, Code: envelope.Code, Message: envelope.Error}
	}
	var raw json.RawMessage
	if err := json.NewDecoder(resp.Body).Decode(&raw); err != nil {
		return nil, fmt.Errorf("解析主站积分响应失败：%w", err)
	}
	return raw, nil
}

func (c *Client) Reserve(ctx context.Context, userID string, task *TaskSnapshot) (*BillingReservation, error) {
	if !c.Enabled() || task == nil || !Billable(task) {
		return &BillingReservation{Enabled: false, Status: "free"}, nil
	}
	if task.ManagedToolFacts != nil {
		return c.ReserveManagedTool(ctx, userID, task, *task.ManagedToolFacts)
	}
	routeRun := task.RouteRun
	if routeRun < 1 {
		routeRun = 1
	}
	body := map[string]any{
		"userId":         mainUserID(userID),
		"idempotencyKey": reserveIdempotencyKey(task, routeRun),
		"taskId":         task.ID,
		"projectId":      task.ProjectID,
		"facts":          Facts(task),
	}
	var reservation BillingReservation
	if err := c.post(ctx, "/reserve", body, &reservation); err != nil {
		return nil, err
	}
	return &reservation, nil
}

func (c *Client) QuoteManagedTool(ctx context.Context, userID string, facts ManagedToolFacts) (*BillingQuote, error) {
	if !c.Enabled() {
		return &BillingQuote{Enabled: false}, nil
	}
	body := map[string]any{"userId": mainUserID(userID), "facts": facts}
	var quote BillingQuote
	if err := c.post(ctx, "/managed-tool/quote", body, &quote); err != nil {
		return nil, err
	}
	return &quote, nil
}

func (c *Client) ReserveManagedTool(ctx context.Context, userID string, task *TaskSnapshot, facts ManagedToolFacts) (*BillingReservation, error) {
	if !c.Enabled() || task == nil {
		return &BillingReservation{Enabled: false, Status: "free"}, nil
	}
	routeRun := task.RouteRun
	if routeRun < 1 {
		routeRun = 1
	}
	body := map[string]any{
		"userId":         mainUserID(userID),
		"idempotencyKey": reserveIdempotencyKey(task, routeRun),
		"taskId":         task.ID,
		"projectId":      task.ProjectID,
		"facts":          facts,
	}
	var reservation BillingReservation
	if err := c.post(ctx, "/managed-tool/reserve", body, &reservation); err != nil {
		return nil, err
	}
	return &reservation, nil
}

func reserveIdempotencyKey(task *TaskSnapshot, routeRun int) string {
	if task == nil {
		return ""
	}
	if operationID := strings.TrimSpace(task.ClientOperationID); operationID != "" {
		return operationID + ":" + strconv.Itoa(routeRun)
	}
	return task.ID + ":" + strconv.Itoa(routeRun)
}

func mainUserID(canvasUserID string) string {
	return strings.TrimPrefix(strings.TrimSpace(canvasUserID), "sso_")
}

func (c *Client) Settle(ctx context.Context, task *TaskSnapshot, outcome string, reason string) (*BillingSettlement, error) {
	if !c.Enabled() || task == nil || strings.TrimSpace(task.BillingHoldID) == "" {
		return &BillingSettlement{Status: "free"}, nil
	}
	body := map[string]any{
		"holdId":      task.BillingHoldID,
		"outcome":     outcome,
		"reason":      reason,
		"actualFacts": SettlementFacts(task),
	}
	var settlement BillingSettlement
	if err := c.post(ctx, "/settle", body, &settlement); err != nil {
		return nil, err
	}
	return &settlement, nil
}

func (c *Client) Release(ctx context.Context, task *TaskSnapshot, reason string) (*BillingSettlement, error) {
	return c.Settle(ctx, task, "failed", reason)
}

func (c *Client) post(ctx context.Context, path string, body any, out any) error {
	raw, err := json.Marshal(body)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.baseURL+"/api/internal/canvas-billing"+path, bytes.NewReader(raw))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	req.Header.Set("x-canvas-billing-secret", c.secret)
	resp, err := c.http.Do(req)
	if err != nil {
		return fmt.Errorf("画布计费服务不可用：%w", err)
	}
	defer resp.Body.Close()
	var envelope struct {
		Error string `json:"error"`
		Code  string `json:"code"`
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		_ = json.NewDecoder(resp.Body).Decode(&envelope)
		if envelope.Error == "" {
			envelope.Error = "画布计费请求失败"
		}
		return &apiError{Status: resp.StatusCode, Code: envelope.Code, Message: envelope.Error}
	}
	if out != nil {
		if err := json.NewDecoder(resp.Body).Decode(out); err != nil {
			return fmt.Errorf("解析画布计费响应失败：%w", err)
		}
	}
	return nil
}

// Billable excludes local executors and private text persistence. The main
// service still re-checks the model rule, so this is only a fast local guard.
func Billable(task *TaskSnapshot) bool {
	if task == nil || strings.TrimSpace(task.Model) == "" || strings.TrimSpace(task.Provider) == "local" {
		return false
	}
	switch task.Type {
	case "timeline_render", "timeline_transcription", "depth_capture", "text":
		return false
	case "canvas_text":
		return billableSmartFilmText(task)
	default:
		return true
	}
}

func billableSmartFilmText(task *TaskSnapshot) bool {
	if task == nil {
		return false
	}
	var input struct {
		Metadata struct {
			Source string `json:"source"`
		} `json:"metadata"`
	}
	if err := json.Unmarshal([]byte(task.InputJSON), &input); err != nil {
		return false
	}
	switch strings.TrimSpace(input.Metadata.Source) {
	case "smart-film-batch-script", "smart-film-batch-worker":
		return true
	default:
		return false
	}
}

// Facts extracts only the parameters needed for pricing. It never forwards
// API keys, channel credentials, prompts, media bytes or headers to the main site.
func Facts(task *TaskSnapshot) map[string]any {
	input := map[string]any{}
	if task != nil {
		_ = json.Unmarshal([]byte(task.InputJSON), &input)
	}
	config, _ := input["config"].(map[string]any)
	videoParameters, _ := input["videoParameters"].(map[string]any)
	metadata, _ := input["metadata"].(map[string]any)
	modelKey := firstString(config["providerModelKey"], config["channelModelKey"], config["model"], videoParameters["model"], taskModel(task))
	category := categoryFor(task)
	duration := firstInt(config["videoSeconds"], videoParameters["videoSeconds"], input["videoSeconds"], config["duration"], videoParameters["duration"], input["duration"], metadata["duration_seconds"])
	if category == "audio" && isDoubaoAudioGenerationModel(modelKey) {
		if audioDuration := firstInt(config["audioDurationSeconds"], input["audioDurationSeconds"], metadata["audioDurationSeconds"]); audioDuration > 0 {
			duration = audioDuration
		}
	}
	autoDuration := isAutoVideoDuration(firstString(
		config["videoSeconds"], videoParameters["videoSeconds"], input["videoSeconds"],
		config["duration"], videoParameters["duration"], input["duration"], metadata["duration"],
	))
	if autoDuration {
		duration = 1
	}
	if duration <= 0 {
		duration = defaultDuration(task, modelKey)
	}
	if autoDuration && duration == 1 {
		duration = maxDurationFor(modelKey)
	}
	resolution := normalizeResolution(firstString(config["vquality"], config["resolution"], videoParameters["vquality"], videoParameters["resolution"], metadata["resolution"], metadata["upscaleResolution"]))
	quality := strings.ToLower(firstString(config["quality"], metadata["quality"], metadata["upscaleQuality"]))
	outputFormat := strings.ToLower(firstString(config["imageOutputFormat"], config["outputFormat"], metadata["imageOutputFormat"], metadata["outputFormat"]))
	speed := strings.ToLower(firstString(config["speed"], metadata["speed"]))
	aspectRatio := firstString(config["size"], config["aspectRatio"], videoParameters["size"], videoParameters["aspectRatio"], input["aspectRatio"], metadata["aspectRatio"])
	prompt := firstString(taskPrompt(task), config["prompt"], input["prompt"], videoParameters["prompt"], metadata["prompt"])
	lyrics := firstString(config["audioLyrics"], input["audioLyrics"], metadata["audioLyrics"])
	if utf8.RuneCountInString(lyrics) > utf8.RuneCountInString(prompt) {
		prompt = lyrics
	}
	imageCount := firstPresentCollectionLength(collectionField{input, "referenceImages"}, collectionField{input, "images"}, collectionField{config, "referenceImages"})
	videoCount := firstPresentCollectionLength(collectionField{input, "referenceVideos"}, collectionField{input, "videos"}, collectionField{config, "referenceVideos"})
	audioCount := firstPresentCollectionLength(collectionField{input, "referenceAudios"}, collectionField{input, "audios"}, collectionField{config, "referenceAudios"})
	outputs := firstInt(config["count"], videoParameters["count"], input["count"], config["n"], input["n"], config["outputCount"])
	if outputs <= 0 {
		outputs = 1
	}
	if isDoubaoAudioSeparationModel(modelKey) {
		// 分轨按实际返回轨数累计计费；报价和预扣先按接口上限 6 轨保守估算，
		// 完成结算时由上游 thirdPartyConsumeMoney 按真实轨数回退差额。
		outputs = 6
	}
	batch := firstInt(config["batch_size"], config["batchSize"], input["batch_size"], input["batchSize"])
	if batch <= 0 {
		batch = 1
	}
	generateAudio := false
	if value, ok := config["videoGenerateAudio"].(string); ok {
		generateAudio = strings.EqualFold(value, "true")
	} else if value, ok := config["videoGenerateAudio"].(bool); ok {
		generateAudio = value
	} else if value, ok := videoParameters["videoGenerateAudio"].(string); ok {
		generateAudio = strings.EqualFold(value, "true")
	} else if value, ok := videoParameters["videoGenerateAudio"].(bool); ok {
		generateAudio = value
	}
	sourceDuration := firstFloat(metadata["sourceDurationSeconds"])
	if raw, ok := metadata["sourceDurationMs"]; ok {
		if milliseconds := firstFloat(raw); milliseconds > 0 {
			sourceDuration = milliseconds / 1000
		}
	}
	if sourceDuration <= 0 {
		sourceDuration = mediaDurationSecondsFromCollections(
			input["referenceVideos"], config["referenceVideos"],
			input["videos"], config["videos"],
		)
	}
	advancedParameters := map[string]any{}
	if providerOptions, ok := metadata["providerOptions"].(map[string]any); ok {
		if imageOptions, ok := providerOptions["runninghub-standard-image"].(map[string]any); ok {
			for _, key := range []string{"thinkingLevel", "complexity", "moderation", "svgModel", "svgReasoningEffort", "frameCount", "frameDurationMs", "outputCompression", "textRecognition"} {
				if value, exists := imageOptions[key]; exists {
					advancedParameters[key] = value
				}
			}
		}
	}
	facts := map[string]any{
		"billable":              Billable(task),
		"modelKey":              modelKey,
		"providerModelKey":      firstString(config["providerModelKey"], modelKey),
		"displayName":           firstString(config["displayName"], modelKey),
		"category":              category,
		"operation":             taskOperation(task),
		"resolution":            resolution,
		"quality":               quality,
		"outputFormat":          outputFormat,
		"speed":                 speed,
		"aspectRatio":           aspectRatio,
		"inputCharacters":       utf8.RuneCountInString(prompt),
		"imageCount":            imageCount,
		"videoCount":            videoCount,
		"audioCount":            audioCount,
		"durationSeconds":       duration,
		"outputCount":           outputs,
		"batchCount":            batch,
		"generateAudio":         generateAudio,
		"sourceDurationSeconds": sourceDuration,
	}
	if len(advancedParameters) > 0 {
		facts["advancedParameters"] = advancedParameters
	}
	if category == "text" {
		textOptions, _ := input["textOptions"].(map[string]any)
		inputTokens := estimateTextTokens(taskPrompt(task), taskInputJSON(task))
		outputTokens := firstInt(
			textOptions["maxOutputTokens"],
			config["maxOutputTokens"],
			input["maxOutputTokens"],
			metadata["maxOutputTokens"],
		)
		if outputTokens <= 0 {
			outputTokens = 4096
		}
		facts["inputTokens"] = inputTokens
		facts["cachedInputTokens"] = 0
		facts["outputTokens"] = outputTokens
	}
	return facts
}

// SettlementFacts only carries values explicitly present in the persisted
// task input. Facts fills defaults for quote/reserve, but forwarding those
// defaults at settlement would overwrite the original reserved facts when
// completion has stripped provider configuration from InputJSON.
func SettlementFacts(task *TaskSnapshot) map[string]any {
	facts := Facts(task)
	input := map[string]any{}
	if task != nil {
		_ = json.Unmarshal([]byte(task.InputJSON), &input)
	}
	config, _ := input["config"].(map[string]any)
	videoParameters, _ := input["videoParameters"].(map[string]any)
	metadata, _ := input["metadata"].(map[string]any)
	audioDurationConfigured := isDoubaoAudioGenerationModel(firstString(facts["modelKey"], facts["providerModelKey"], taskModel(task))) &&
		firstInt(config["audioDurationSeconds"], input["audioDurationSeconds"], metadata["audioDurationSeconds"]) > 0
	if firstInt(config["videoSeconds"], videoParameters["videoSeconds"], input["videoSeconds"], config["duration"], videoParameters["duration"], input["duration"], metadata["duration_seconds"]) <= 0 && !audioDurationConfigured {
		delete(facts, "durationSeconds")
	}
	if firstString(config["vquality"], config["resolution"], videoParameters["vquality"], videoParameters["resolution"], metadata["resolution"], metadata["upscaleResolution"]) == "" {
		delete(facts, "resolution")
	}
	if firstString(config["quality"], metadata["quality"], metadata["upscaleQuality"]) == "" {
		delete(facts, "quality")
	}
	if firstString(config["speed"], metadata["speed"]) == "" {
		delete(facts, "speed")
	}
	if firstInt(config["count"], videoParameters["count"], input["count"], config["n"], input["n"], config["outputCount"]) <= 0 {
		delete(facts, "outputCount")
	}
	if firstInt(config["batch_size"], config["batchSize"], input["batch_size"], input["batchSize"]) <= 0 {
		delete(facts, "batchCount")
	}
	_, audioString := config["videoGenerateAudio"].(string)
	_, audioBool := config["videoGenerateAudio"].(bool)
	_, videoAudioString := videoParameters["videoGenerateAudio"].(string)
	_, videoAudioBool := videoParameters["videoGenerateAudio"].(bool)
	if !audioString && !audioBool && !videoAudioString && !videoAudioBool {
		delete(facts, "generateAudio")
	}
	return facts
}

func taskModel(task *TaskSnapshot) string {
	if task == nil {
		return ""
	}
	return task.Model
}

func taskOperation(task *TaskSnapshot) string {
	if task == nil {
		return ""
	}
	return task.Operation
}

func categoryFor(task *TaskSnapshot) string {
	taskType := ""
	if task != nil {
		taskType = task.Type
	}
	switch {
	case strings.Contains(taskType, "video"):
		return "video"
	case strings.Contains(taskType, "image"):
		return "image"
	case strings.Contains(taskType, "audio"):
		return "audio"
	case strings.Contains(taskType, "text"):
		return "text"
	case strings.Contains(taskType, "upscale"):
		return "upscale"
	default:
		return "image"
	}
}

func isDoubaoAudioGenerationModel(modelKey string) bool {
	modelKey = strings.ToLower(strings.TrimSpace(modelKey))
	return strings.Contains(modelKey, "doubao-seed-audio") && strings.Contains(modelKey, "generation")
}

func isDoubaoAudioSeparationModel(modelKey string) bool {
	modelKey = strings.ToLower(strings.TrimSpace(modelKey))
	return strings.Contains(modelKey, "doubao-seed-audio") && strings.Contains(modelKey, "separation")
}

func taskPrompt(task *TaskSnapshot) string {
	if task == nil {
		return ""
	}
	return task.Prompt
}

func taskInputJSON(task *TaskSnapshot) string {
	if task == nil {
		return ""
	}
	return task.InputJSON
}

// estimateTextTokens is deliberately conservative: CJK text is commonly close
// to one token per rune, while ASCII text averages roughly four runes per token.
// Actual usage replaces this estimate during settlement.
func estimateTextTokens(prompt, inputJSON string) int {
	ascii, nonASCII := 0, 0
	for _, runeValue := range prompt + "\n" + inputJSON {
		if runeValue <= 0x7f {
			ascii++
		} else {
			nonASCII++
		}
	}
	estimated := (ascii+3)/4 + nonASCII + 64
	if estimated < 1 {
		return 1
	}
	return estimated
}

func normalizeResolution(value string) string {
	resolution := strings.ToLower(strings.TrimSpace(value))
	if resolution == "" {
		return ""
	}
	if _, err := strconv.Atoi(resolution); err == nil {
		return resolution + "p"
	}
	return resolution
}

func isAutoVideoDuration(value string) bool {
	normalized := strings.ToLower(strings.TrimSpace(value))
	return normalized == "-1" || normalized == "auto"
}

func defaultDuration(task *TaskSnapshot, modelKey string) int {
	if strings.Contains(strings.ToLower(modelKey), "minimax-h3") || strings.Contains(strings.ToLower(modelKey), "happywan-") {
		return 5
	}
	if strings.Contains(strings.ToLower(modelKey), "seedance") {
		return 6
	}
	if task != nil && strings.Contains(task.Type, "video") {
		return 5
	}
	return 1
}

func maxDurationFor(modelKey string) int {
	normalized := strings.ToLower(modelKey)
	if strings.Contains(normalized, "minimax-h3") {
		return 15
	}
	if strings.Contains(normalized, "happywan-") {
		return 45
	}
	return 30
}

func mediaDurationSecondsFromCollections(values ...any) float64 {
	for _, value := range values {
		items, ok := value.([]any)
		if !ok || len(items) == 0 {
			continue
		}
		total := 0.0
		for _, item := range items {
			entry, ok := item.(map[string]any)
			if !ok {
				continue
			}
			if milliseconds := firstFloat(entry["durationMs"]); milliseconds > 0 {
				total += milliseconds / 1000
				continue
			}
			if seconds := firstFloat(entry["durationSeconds"], entry["duration"]); seconds > 0 {
				total += seconds
			}
		}
		if total > 0 {
			return total
		}
	}
	return 0
}

func firstString(values ...any) string {
	for _, value := range values {
		switch typed := value.(type) {
		case string:
			if strings.TrimSpace(typed) != "" {
				return strings.TrimSpace(typed)
			}
		case fmt.Stringer:
			if strings.TrimSpace(typed.String()) != "" {
				return strings.TrimSpace(typed.String())
			}
		}
	}
	return ""
}

type collectionField struct {
	values map[string]any
	key    string
}

// An explicitly present empty collection is authoritative. Falling back to a
// stale config copy would over-reserve MiniMax/Seedream requests that actually
// have no references.
func firstPresentCollectionLength(fields ...collectionField) int {
	for _, field := range fields {
		if field.values == nil {
			continue
		}
		value, present := field.values[field.key]
		if present {
			return collectionLength(value)
		}
	}
	return 0
}
func collectionLength(value any) int {
	switch typed := value.(type) {
	case []any:
		return len(typed)
	case []string:
		return len(typed)
	default:
		return 0
	}
}

func firstNonZeroInt(values ...int) int {
	for _, value := range values {
		if value > 0 {
			return value
		}
	}
	return 0
}

func firstInt(values ...any) int {
	for _, value := range values {
		switch typed := value.(type) {
		case int:
			if typed > 0 {
				return typed
			}
		case int64:
			if typed > 0 {
				return int(typed)
			}
		case float64:
			if typed > 0 {
				return int(typed)
			}
		case json.Number:
			if parsed, err := typed.Int64(); err == nil && parsed > 0 {
				return int(parsed)
			}
		case string:
			if parsed, err := strconv.Atoi(strings.TrimSpace(typed)); err == nil && parsed > 0 {
				return parsed
			}
		}
	}
	return 0
}

func firstFloat(values ...any) float64 {
	for _, value := range values {
		switch typed := value.(type) {
		case float64:
			if typed > 0 {
				return typed
			}
		case int:
			if typed > 0 {
				return float64(typed)
			}
		case string:
			if parsed, err := strconv.ParseFloat(strings.TrimSpace(typed), 64); err == nil && parsed > 0 {
				return parsed
			}
		}
	}
	return 0
}
