package assistantdiagnostics

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"sort"
	"strings"
	"time"

	"gorm.io/gorm"

	"infinite-canvas/backend/internal/model"
)

const (
	maxDiagnosticsLedgerRecords = 20000
	maxDiagnosticsAttempts      = 5000
	maxDiagnosticsGroups        = 200
	maxDiagnosticsRecent        = 200
	acceptanceChannelPrefix     = "aicyld-codex-fault-"
)

var builtInAcceptanceUserIDs = map[string]struct{}{
	"sso_cmxbdgymr0ainb841p9yv51jo": {},
	"sso_cmxbdgyt20aiob841clmm7qvb": {},
}

type ModelDiagnosticsQuery struct {
	From              time.Time
	To                time.Time
	TurnID            string
	Limit             int
	IncludeAcceptance bool
}

type ModelDiagnosticsFilter struct {
	IncludeAcceptance bool `json:"includeAcceptance"`
	ExcludedAttempts  int  `json:"excludedAttempts"`
}

type ModelDiagnosticsWindow struct {
	From time.Time `json:"from"`
	To   time.Time `json:"to"`
}

type ModelDiagnosticsCoverage struct {
	Status           string `json:"status"`
	Reason           string `json:"reason,omitempty"`
	LedgerFiles      int    `json:"ledgerFiles"`
	LedgerRecords    int    `json:"ledgerRecords"`
	MatchedRecords   int    `json:"matchedRecords"`
	UnmatchedRecords int    `json:"unmatchedRecords"`
	InvalidRecords   int    `json:"invalidRecords"`
	Truncated        bool   `json:"truncated"`
}

type ModelDiagnosticsSummary struct {
	Requests        int            `json:"requests"`
	Succeeded       int            `json:"succeeded"`
	Failed          int            `json:"failed"`
	Unknown         int            `json:"unknown"`
	SuccessRate     float64        `json:"successRate"`
	P50DurationMs   int64          `json:"p50DurationMs"`
	P95DurationMs   int64          `json:"p95DurationMs"`
	ErrorCategories map[string]int `json:"errorCategories"`
}

type ModelDiagnosticsGroup struct {
	Key              string         `json:"key"`
	UserID           string         `json:"userId"`
	ChannelID        string         `json:"channelId"`
	ChannelName      string         `json:"channelName"`
	ResolvedModelKey string         `json:"resolvedModelKey"`
	ResolvedModel    string         `json:"resolvedModel"`
	Protocol         string         `json:"protocol"`
	Requests         int            `json:"requests"`
	Succeeded        int            `json:"succeeded"`
	Failed           int            `json:"failed"`
	SuccessRate      float64        `json:"successRate"`
	P50DurationMs    int64          `json:"p50DurationMs"`
	P95DurationMs    int64          `json:"p95DurationMs"`
	ErrorCategories  map[string]int `json:"errorCategories"`
}

type ModelDiagnosticsAlert struct {
	Code      string  `json:"code"`
	Severity  string  `json:"severity"`
	Message   string  `json:"message"`
	Observed  float64 `json:"observed"`
	Threshold float64 `json:"threshold"`
}

type ModelDiagnosticsAttempt struct {
	Acceptance       bool       `json:"acceptance"`
	AcceptanceReason string     `json:"acceptanceReason,omitempty"`
	AttemptID        string     `json:"attemptId"`
	TurnID           string     `json:"turnId"`
	UserID           string     `json:"userId"`
	CanvasID         string     `json:"canvasId"`
	SessionID        string     `json:"sessionId,omitempty"`
	RequestID        string     `json:"requestId,omitempty"`
	DispatchIndex    int        `json:"dispatchIndex,omitempty"`
	RequestedModel   string     `json:"requestedModel"`
	ResolvedModelKey string     `json:"resolvedModelKey"`
	ResolvedModel    string     `json:"resolvedModel"`
	ChannelID        string     `json:"channelId"`
	ChannelName      string     `json:"channelName"`
	Protocol         string     `json:"protocol"`
	Status           string     `json:"status"`
	Reason           string     `json:"reason,omitempty"`
	Category         string     `json:"category,omitempty"`
	HTTPStatus       int        `json:"httpStatus,omitempty"`
	DurationMs       int64      `json:"durationMs,omitempty"`
	FirstByteMs      int64      `json:"firstByteMs,omitempty"`
	DispatchedAt     time.Time  `json:"dispatchedAt"`
	SettledAt        *time.Time `json:"settledAt,omitempty"`
}

type ModelDiagnosticsTurn struct {
	TurnID           string                    `json:"turnId"`
	Acceptance       bool                      `json:"acceptance"`
	AcceptanceReason string                    `json:"acceptanceReason,omitempty"`
	UserID           string                    `json:"userId"`
	CanvasID         string                    `json:"canvasId"`
	State            string                    `json:"state"`
	RequestedModel   string                    `json:"requestedModel"`
	ResolvedModelKey string                    `json:"resolvedModelKey"`
	ResolvedModel    string                    `json:"resolvedModel"`
	ChannelID        string                    `json:"channelId"`
	ChannelName      string                    `json:"channelName"`
	Protocol         string                    `json:"protocol"`
	Locked           bool                      `json:"locked"`
	Undone           bool                      `json:"undone"`
	CreatedAt        time.Time                 `json:"createdAt"`
	UpdatedAt        time.Time                 `json:"updatedAt"`
	Attempts         []ModelDiagnosticsAttempt `json:"attempts"`
}

type AssistantModelDiagnostics struct {
	GeneratedAt time.Time                 `json:"generatedAt"`
	Window      ModelDiagnosticsWindow    `json:"window"`
	Filter      ModelDiagnosticsFilter    `json:"filter"`
	Coverage    ModelDiagnosticsCoverage  `json:"coverage"`
	Summary     ModelDiagnosticsSummary   `json:"summary"`
	Groups      []ModelDiagnosticsGroup   `json:"groups"`
	Alerts      []ModelDiagnosticsAlert   `json:"alerts"`
	Recent      []ModelDiagnosticsAttempt `json:"recent"`
	Turn        *ModelDiagnosticsTurn     `json:"turn,omitempty"`
}

type dispatchLedgerEntry struct {
	ID            string
	At            time.Time
	LaunchID      string
	TurnID        string
	CanvasID      string
	SessionID     string
	RequestID     string
	Model         string
	DispatchIndex int
	Status        string
	Reason        string
	RawStopReason string
	HTTPStatus    int
	DurationMs    int64
	HasDuration   bool
	FirstByteMs   int64
	HasFirstByte  bool
}

type attemptState struct {
	entry    dispatchLedgerEntry
	terminal *dispatchLedgerEntry
	reason   string
}

func (r *Reader) AssistantModelDiagnostics(db *gorm.DB, query ModelDiagnosticsQuery) (AssistantModelDiagnostics, error) {
	out := AssistantModelDiagnostics{
		GeneratedAt: time.Now().UTC(),
		Window:      ModelDiagnosticsWindow{From: query.From.UTC(), To: query.To.UTC()},
		Filter:      ModelDiagnosticsFilter{IncludeAcceptance: query.IncludeAcceptance},
		Coverage:    ModelDiagnosticsCoverage{Status: "complete"},
		Summary:     emptyModelDiagnosticsSummary(),
		Groups:      []ModelDiagnosticsGroup{},
		Alerts:      []ModelDiagnosticsAlert{},
		Recent:      []ModelDiagnosticsAttempt{},
	}
	if db == nil {
		return out, errors.New("assistant_diagnostics_database_unavailable")
	}
	if !query.To.After(query.From) {
		return out, errors.New("assistant_diagnostics_window_invalid")
	}
	query.TurnID = strings.TrimSpace(query.TurnID)
	if query.Limit <= 0 {
		query.Limit = 50
	}
	if query.Limit > maxDiagnosticsRecent {
		query.Limit = maxDiagnosticsRecent
	}

	entries, coverage, err := r.readDispatchLedger(query.From, query.To)
	out.Coverage = coverage
	if err != nil {
		return out, err
	}
	if query.TurnID != "" {
		filtered := make([]dispatchLedgerEntry, 0, len(entries))
		for _, entry := range entries {
			if entry.TurnID == query.TurnID {
				filtered = append(filtered, entry)
			}
		}
		entries = filtered
	}
	turnIDs := uniqueLedgerTurnIDs(entries)
	routes, turns, err := loadModelDiagnosticsRows(db, query.TurnID, turnIDs)
	if err != nil {
		return out, err
	}
	routeByTurn := make(map[string]model.AssistantModelRoute, len(routes))
	for _, route := range routes {
		routeByTurn[route.TurnID] = route
	}
	turnByID := make(map[string]model.AssistantTurn, len(turns))
	for _, turn := range turns {
		turnByID[turn.TurnID] = turn
	}

	attempts := buildModelDiagnosticsAttempts(entries, routeByTurn, turnByID, &out.Coverage)
	if query.TurnID == "" && !query.IncludeAcceptance {
		filtered := make([]ModelDiagnosticsAttempt, 0, len(attempts))
		for _, attempt := range attempts {
			if attempt.Acceptance {
				out.Filter.ExcludedAttempts++
				continue
			}
			filtered = append(filtered, attempt)
		}
		attempts = filtered
	}
	out.Summary = summarizeModelDiagnostics(attempts)
	out.Groups = groupModelDiagnostics(attempts)
	out.Alerts = modelDiagnosticsAlerts(attempts)
	out.Recent = recentModelDiagnostics(attempts, query.Limit)

	if query.TurnID != "" {
		if route, ok := routeByTurn[query.TurnID]; ok {
			out.Turn = modelDiagnosticsTurn(route, turnByID[query.TurnID], attempts)
		}
	}
	if out.Coverage.Status == "complete" && (out.Coverage.InvalidRecords > 0 || out.Coverage.UnmatchedRecords > 0) {
		out.Coverage.Status = "partial"
		out.Coverage.Reason = "dispatch_records_partially_unscoped"
	}
	return out, nil
}

func emptyModelDiagnosticsSummary() ModelDiagnosticsSummary {
	return ModelDiagnosticsSummary{ErrorCategories: map[string]int{}}
}

func (r *Reader) readDispatchLedger(from, to time.Time) ([]dispatchLedgerEntry, ModelDiagnosticsCoverage, error) {
	coverage := ModelDiagnosticsCoverage{Status: "complete"}
	out := make([]dispatchLedgerEntry, 0, 256)
	if r == nil || strings.TrimSpace(r.dataDir) == "" {
		coverage.Status, coverage.Reason = "unavailable", "assistant_directory_unavailable"
		return out, coverage, nil
	}
	root, err := os.OpenRoot(r.dataDir)
	if err != nil {
		coverage.Status, coverage.Reason = "unavailable", "assistant_directory_unavailable"
		return out, coverage, nil
	}
	defer root.Close()
	for part := 0; part < 4; part++ {
		name := "agent-requests.jsonl"
		if part > 0 {
			name += fmt.Sprintf(".%d", part)
		}
		file, openErr := root.Open(name)
		if os.IsNotExist(openErr) {
			continue
		}
		if openErr != nil {
			coverage.Status, coverage.Reason = "partial", "dispatch_ledger_unavailable"
			continue
		}
		coverage.LedgerFiles++
		limited := io.LimitReader(file, 1<<20+1)
		body, readErr := io.ReadAll(limited)
		file.Close()
		if readErr != nil {
			coverage.Status, coverage.Reason = "partial", "dispatch_ledger_unreadable"
			continue
		}
		if len(body) > 1<<20 {
			coverage.Status, coverage.Reason = "partial", "dispatch_ledger_too_large"
			body = body[:1<<20]
		}
		scanner := bufio.NewScanner(strings.NewReader(string(body)))
		scanner.Buffer(make([]byte, 4096), 64<<10)
		for scanner.Scan() {
			coverage.LedgerRecords++
			entry, ok := parseDispatchLedgerEntry(scanner.Bytes())
			if !ok {
				coverage.InvalidRecords++
				continue
			}
			if entry.At.Before(from) || entry.At.After(to) {
				continue
			}
			out = append(out, entry)
			if len(out) > maxDiagnosticsLedgerRecords {
				coverage.Status, coverage.Reason = "truncated", "dispatch_ledger_limit"
				coverage.Truncated = true
				return out[:maxDiagnosticsLedgerRecords], coverage, nil
			}
		}
		if scanner.Err() != nil {
			coverage.Status, coverage.Reason = "partial", "dispatch_ledger_unreadable"
		}
	}
	if len(out) == 0 && coverage.Status == "complete" {
		coverage.Status, coverage.Reason = "unavailable", "no_dispatch_records_in_window"
	}
	return out, coverage, nil
}

func parseDispatchLedgerEntry(line []byte) (dispatchLedgerEntry, bool) {
	var raw struct {
		ID            string `json:"id"`
		At            string `json:"at"`
		LaunchID      string `json:"launchId"`
		TurnID        string `json:"turnId"`
		CanvasID      string `json:"canvasId"`
		SessionID     string `json:"sessionId"`
		RequestID     string `json:"requestId"`
		Model         string `json:"model"`
		DispatchIndex int    `json:"dispatchIndex"`
		Status        string `json:"status"`
		Reason        string `json:"reason"`
		RawStopReason string `json:"rawStopReason"`
		HTTPStatus    int    `json:"httpStatus"`
		DurationMs    *int64 `json:"durationMs"`
		FirstByteMs   *int64 `json:"firstByteMs"`
	}
	if json.Unmarshal(line, &raw) != nil {
		return dispatchLedgerEntry{}, false
	}
	stamp, err := time.Parse(time.RFC3339Nano, raw.At)
	if err != nil || safeLedgerValue(raw.TurnID) == "" {
		return dispatchLedgerEntry{}, false
	}
	entry := dispatchLedgerEntry{
		ID: safeLedgerValue(raw.ID), At: stamp.UTC(), LaunchID: safeLedgerValue(raw.LaunchID),
		TurnID: safeLedgerValue(raw.TurnID), CanvasID: safeLedgerValue(raw.CanvasID), SessionID: safeLedgerValue(raw.SessionID),
		RequestID: safeLedgerValue(raw.RequestID), Model: safeLedgerValue(raw.Model), DispatchIndex: raw.DispatchIndex,
		Status: safeLedgerCode(raw.Status), Reason: safeLedgerCode(raw.Reason), RawStopReason: safeLedgerCode(raw.RawStopReason),
		HTTPStatus: raw.HTTPStatus,
	}
	if raw.DurationMs != nil && *raw.DurationMs >= 0 && *raw.DurationMs <= 86400000 {
		entry.DurationMs, entry.HasDuration = *raw.DurationMs, true
	}
	if raw.FirstByteMs != nil && *raw.FirstByteMs >= 0 && *raw.FirstByteMs <= 86400000 {
		entry.FirstByteMs, entry.HasFirstByte = *raw.FirstByteMs, true
	}
	if entry.ID == "" || entry.TurnID == "" {
		return dispatchLedgerEntry{}, false
	}
	return entry, true
}

func uniqueLedgerTurnIDs(entries []dispatchLedgerEntry) []string {
	seen := make(map[string]struct{}, len(entries))
	out := make([]string, 0, len(entries))
	for _, entry := range entries {
		if _, ok := seen[entry.TurnID]; ok {
			continue
		}
		seen[entry.TurnID] = struct{}{}
		out = append(out, entry.TurnID)
	}
	return out
}

func loadModelDiagnosticsRows(db *gorm.DB, turnID string, turnIDs []string) ([]model.AssistantModelRoute, []model.AssistantTurn, error) {
	if strings.TrimSpace(turnID) != "" {
		turnIDs = []string{strings.TrimSpace(turnID)}
	}
	if len(turnIDs) == 0 {
		return []model.AssistantModelRoute{}, []model.AssistantTurn{}, nil
	}
	routes := make([]model.AssistantModelRoute, 0, len(turnIDs))
	turns := make([]model.AssistantTurn, 0, len(turnIDs))
	for start := 0; start < len(turnIDs); start += 400 {
		end := start + 400
		if end > len(turnIDs) {
			end = len(turnIDs)
		}
		chunk := turnIDs[start:end]
		var routeRows []model.AssistantModelRoute
		if err := db.Where("turn_id IN ?", chunk).Find(&routeRows).Error; err != nil {
			return nil, nil, err
		}
		routes = append(routes, routeRows...)
		var turnRows []model.AssistantTurn
		if err := db.Select("turn_id", "user_id", "canvas_id", "state", "created_at", "updated_at", "undone").Where("turn_id IN ?", chunk).Find(&turnRows).Error; err != nil {
			return nil, nil, err
		}
		turns = append(turns, turnRows...)
	}
	return routes, turns, nil
}

func buildModelDiagnosticsAttempts(entries []dispatchLedgerEntry, routes map[string]model.AssistantModelRoute, turns map[string]model.AssistantTurn, coverage *ModelDiagnosticsCoverage) []ModelDiagnosticsAttempt {
	sort.SliceStable(entries, func(i, j int) bool { return entries[i].At.Before(entries[j].At) })
	states := make(map[string]*attemptState)
	hints := make([]dispatchLedgerEntry, 0)
	for _, entry := range entries {
		if entry.DispatchIndex <= 0 {
			if strings.TrimSpace(entry.Reason) != "" {
				hints = append(hints, entry)
			}
			continue
		}
		key := fmt.Sprintf("%s:%d", entry.TurnID, entry.DispatchIndex)
		state := states[key]
		if state == nil {
			state = &attemptState{entry: entry}
			states[key] = state
		}
		if entry.Status == "ok" || entry.Status == "error" {
			if state.terminal == nil {
				copy := entry
				state.terminal = &copy
			} else {
				merged := mergeTerminalDispatch(*state.terminal, entry)
				state.terminal = &merged
			}
		}
		if isDiagnosticsFailureReason(entry.Reason) {
			state.reason = preferDiagnosticsReason(state.reason, entry.Reason)
		}
	}
	for _, hint := range hints {
		var best *attemptState
		for _, state := range states {
			if state.entry.TurnID != hint.TurnID || (hint.RequestID != "" && state.entry.RequestID != hint.RequestID) || (hint.Model != "" && state.entry.Model != hint.Model) {
				continue
			}
			if best == nil || state.entry.At.After(best.entry.At) || (state.entry.At.Equal(best.entry.At) && state.entry.DispatchIndex > best.entry.DispatchIndex) {
				best = state
			}
		}
		if best == nil {
			key := "hint:" + hint.ID
			if hint.ID == "" {
				key = fmt.Sprintf("hint:%s:%d", hint.TurnID, hint.At.UnixNano())
			}
			best = &attemptState{entry: hint}
			states[key] = best
		}
		best.reason = preferDiagnosticsReason(best.reason, hint.Reason)
	}

	out := make([]ModelDiagnosticsAttempt, 0, len(states))
	matched := 0
	for _, state := range states {
		route, ok := routes[state.entry.TurnID]
		if !ok {
			coverage.UnmatchedRecords++
			continue
		}
		matched++
		acceptanceReason := diagnosticsAcceptanceReason(route.UserID, route.ChannelID)
		attempt := ModelDiagnosticsAttempt{
			AttemptID: attemptID(state.entry, route.TurnID), TurnID: route.TurnID,
			Acceptance: acceptanceReason != "", AcceptanceReason: acceptanceReason, UserID: route.UserID,
			CanvasID:  firstNonEmpty(state.entry.CanvasID, turns[state.entry.TurnID].CanvasID),
			SessionID: state.entry.SessionID, RequestID: state.entry.RequestID, DispatchIndex: state.entry.DispatchIndex,
			RequestedModel: route.RequestedModel, ResolvedModelKey: route.ResolvedModelKey, ResolvedModel: route.ResolvedModel,
			ChannelID: route.ChannelID, ChannelName: route.ChannelName, Protocol: route.Protocol,
			DispatchedAt: state.entry.At, Status: "unknown", Reason: state.reason,
		}
		if state.terminal != nil {
			settled := state.terminal.At
			attempt.SettledAt = &settled
			attempt.HTTPStatus = state.terminal.HTTPStatus
			if state.terminal.HasDuration {
				attempt.DurationMs = state.terminal.DurationMs
			}
			if state.terminal.HasFirstByte {
				attempt.FirstByteMs = state.terminal.FirstByteMs
			}
			if state.reason == "" {
				attempt.Reason = state.terminal.Reason
			}
			switch {
			case isDiagnosticsFailureReason(attempt.Reason):
				attempt.Status = "failed"
			case state.terminal.Status == "ok":
				attempt.Status = "succeeded"
				attempt.Reason = ""
			default:
				attempt.Status = "failed"
			}
		} else if isDiagnosticsFailureReason(attempt.Reason) {
			attempt.Status = "failed"
		}
		if attempt.Status == "failed" {
			attempt.Category = classifyDiagnosticsCategory(attempt.Reason, attempt.HTTPStatus)
		}
		out = append(out, attempt)
		if len(out) >= maxDiagnosticsAttempts {
			coverage.Status, coverage.Reason = "truncated", "dispatch_attempt_limit"
			coverage.Truncated = true
			break
		}
	}
	coverage.MatchedRecords = matched
	sort.SliceStable(out, func(i, j int) bool { return attemptTime(out[i]).Before(attemptTime(out[j])) })
	return out
}

func mergeTerminalDispatch(current, next dispatchLedgerEntry) dispatchLedgerEntry {
	if next.At.After(current.At) {
		current.At = next.At
	}
	if next.Status == "ok" || next.Status == "error" {
		current.Status = next.Status
	}
	if next.HTTPStatus >= 100 && next.HTTPStatus <= 599 {
		current.HTTPStatus = next.HTTPStatus
	}
	if next.HasDuration {
		current.DurationMs, current.HasDuration = next.DurationMs, true
	}
	if next.HasFirstByte {
		current.FirstByteMs, current.HasFirstByte = next.FirstByteMs, true
	}
	if next.Reason != "" {
		current.Reason = next.Reason
	}
	return current
}

func attemptID(entry dispatchLedgerEntry, turnID string) string {
	if entry.ID != "" {
		return "dispatch:" + entry.ID
	}
	if entry.DispatchIndex > 0 {
		return fmt.Sprintf("turn:%s:dispatch:%d", turnID, entry.DispatchIndex)
	}
	return fmt.Sprintf("turn:%s:at:%d", turnID, entry.At.UnixMilli())
}

func preferDiagnosticsReason(current, next string) string {
	if current == "" {
		return next
	}
	if next == "" {
		return current
	}
	if diagnosticsReasonPriority(next) >= diagnosticsReasonPriority(current) {
		return next
	}
	return current
}

func isDiagnosticsFailureReason(reason string) bool {
	reason = strings.TrimSpace(reason)
	return reason != "" && reason != "http_200"
}

func diagnosticsReasonPriority(reason string) int {
	switch reason {
	case "provider_quota_exhausted":
		return 100
	case "provider_rate_limited":
		return 95
	case "stream_idle_timeout", "upstream_eof_before_first_byte":
		return 90
	case "provider_unavailable", "network_error", "network_eof", "model_network_error":
		return 85
	case "model_not_configured":
		return 82
	case "partial_output_stream_interrupted", "stream_ended_without_finish_reason":
		return 80
	case "http_500", "http_502", "http_503", "http_504", "http_5xx":
		return 75
	case "model_content_filtered", "model_output_truncated":
		return 70
	case "http_429":
		return 65
	case "http_401", "http_402", "http_403", "http_400", "http_404", "http_408", "http_413", "http_422", "http_4xx":
		return 60
	case "aborted":
		return 50
	case "model_error":
		return 10
	default:
		return 40
	}
}

func classifyDiagnosticsCategory(reason string, httpStatus int) string {
	reason = strings.TrimSpace(reason)
	switch reason {
	case "provider_rate_limited", "http_429":
		return "rate_limited"
	case "provider_quota_exhausted", "http_402":
		return "quota_exhausted"
	case "provider_unavailable", "http_500", "http_502", "http_503", "http_504", "http_5xx", "network_error", "network_eof", "model_network_error":
		return "provider_unavailable"
	case "model_not_configured":
		return "model_unavailable"
	case "stream_idle_timeout", "upstream_eof_before_first_byte":
		return "first_byte_timeout"
	case "partial_output_stream_interrupted", "stream_ended_without_finish_reason":
		return "stream_interrupted"
	case "model_content_filtered":
		return "content_filtered"
	case "model_output_truncated":
		return "output_truncated"
	case "aborted":
		return "aborted"
	}
	if httpStatus >= 500 {
		return "provider_unavailable"
	}
	if httpStatus == 429 {
		return "rate_limited"
	}
	if httpStatus == 402 {
		return "quota_exhausted"
	}
	if httpStatus >= 400 {
		return "request_rejected"
	}
	if reason == "" {
		return ""
	}
	return "model_error"
}

func summarizeModelDiagnostics(attempts []ModelDiagnosticsAttempt) ModelDiagnosticsSummary {
	out := emptyModelDiagnosticsSummary()
	durations := make([]int64, 0, len(attempts))
	for _, attempt := range attempts {
		switch attempt.Status {
		case "succeeded":
			out.Requests++
			out.Succeeded++
			if attempt.DurationMs > 0 {
				durations = append(durations, attempt.DurationMs)
			}
		case "failed":
			out.Requests++
			out.Failed++
			if attempt.DurationMs > 0 {
				durations = append(durations, attempt.DurationMs)
			}
			if attempt.Category != "" {
				out.ErrorCategories[attempt.Category]++
			}
		default:
			out.Unknown++
		}
	}
	if out.Requests > 0 {
		out.SuccessRate = roundRate(float64(out.Succeeded) / float64(out.Requests))
	}
	out.P50DurationMs = quantileDuration(durations, 0.50)
	out.P95DurationMs = quantileDuration(durations, 0.95)
	return out
}

func groupModelDiagnostics(attempts []ModelDiagnosticsAttempt) []ModelDiagnosticsGroup {
	type aggregate struct {
		group     ModelDiagnosticsGroup
		durations []int64
	}
	byKey := make(map[string]*aggregate)
	for _, attempt := range attempts {
		if attempt.Status != "succeeded" && attempt.Status != "failed" {
			continue
		}
		key := attempt.UserID + "\x00" + attempt.ChannelID + "\x00" + attempt.ResolvedModelKey
		current := byKey[key]
		if current == nil {
			current = &aggregate{group: ModelDiagnosticsGroup{
				Key: key, UserID: attempt.UserID, ChannelID: attempt.ChannelID, ChannelName: attempt.ChannelName,
				ResolvedModelKey: attempt.ResolvedModelKey, ResolvedModel: attempt.ResolvedModel, Protocol: attempt.Protocol,
				ErrorCategories: map[string]int{},
			}}
			byKey[key] = current
		}
		current.group.Requests++
		if attempt.Status == "succeeded" {
			current.group.Succeeded++
		} else {
			current.group.Failed++
			if attempt.Category != "" {
				current.group.ErrorCategories[attempt.Category]++
			}
		}
		if attempt.DurationMs > 0 {
			current.durations = append(current.durations, attempt.DurationMs)
		}
	}
	out := make([]ModelDiagnosticsGroup, 0, len(byKey))
	for _, item := range byKey {
		item.group.SuccessRate = roundRate(float64(item.group.Succeeded) / float64(item.group.Requests))
		item.group.P50DurationMs = quantileDuration(item.durations, 0.50)
		item.group.P95DurationMs = quantileDuration(item.durations, 0.95)
		out = append(out, item.group)
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Requests != out[j].Requests {
			return out[i].Requests > out[j].Requests
		}
		if out[i].UserID != out[j].UserID {
			return out[i].UserID < out[j].UserID
		}
		return out[i].Key < out[j].Key
	})
	if len(out) > maxDiagnosticsGroups {
		out = out[:maxDiagnosticsGroups]
	}
	return out
}

func modelDiagnosticsAlerts(attempts []ModelDiagnosticsAttempt) []ModelDiagnosticsAlert {
	known := make([]ModelDiagnosticsAttempt, 0, len(attempts))
	for _, attempt := range attempts {
		if attempt.Status == "succeeded" || attempt.Status == "failed" {
			known = append(known, attempt)
		}
	}
	sort.SliceStable(known, func(i, j int) bool { return attemptTime(known[i]).Before(attemptTime(known[j])) })
	out := make([]ModelDiagnosticsAlert, 0, 3)
	if lastConsecutive(known, 3, func(attempt ModelDiagnosticsAttempt) bool {
		return attempt.HTTPStatus >= 500 && attempt.HTTPStatus <= 599
	}) {
		out = append(out, ModelDiagnosticsAlert{Code: "provider_5xx_streak", Severity: "critical", Message: "最近 3 次模型请求连续返回 5xx，请检查上游渠道和模型服务状态。", Observed: 3, Threshold: 3})
	}
	rateLimited, total := 0, 0
	for _, attempt := range known {
		total++
		if attempt.Category == "rate_limited" {
			rateLimited++
		}
	}
	if total > 0 {
		ratio := float64(rateLimited) / float64(total)
		if ratio > 0.20 {
			out = append(out, ModelDiagnosticsAlert{Code: "provider_rate_limit_ratio", Severity: "warning", Message: fmt.Sprintf("当前窗口模型限流占比 %.1f%%，超过 20%% 告警阈值。", ratio*100), Observed: roundRate(ratio), Threshold: 0.20})
		}
	}
	if lastConsecutive(known, 3, func(attempt ModelDiagnosticsAttempt) bool { return attempt.FirstByteMs > 30000 }) {
		out = append(out, ModelDiagnosticsAlert{Code: "first_byte_latency_streak", Severity: "warning", Message: "最近 3 次模型请求首字延迟均超过 30 秒，请检查上游网络或模型负载。", Observed: 3, Threshold: 3})
	}
	return out
}

func lastConsecutive(attempts []ModelDiagnosticsAttempt, count int, match func(ModelDiagnosticsAttempt) bool) bool {
	if count <= 0 || len(attempts) < count {
		return false
	}
	for index := len(attempts) - count; index < len(attempts); index++ {
		if !match(attempts[index]) {
			return false
		}
	}
	return true
}

func recentModelDiagnostics(attempts []ModelDiagnosticsAttempt, limit int) []ModelDiagnosticsAttempt {
	out := append([]ModelDiagnosticsAttempt(nil), attempts...)
	sort.SliceStable(out, func(i, j int) bool { return attemptTime(out[i]).After(attemptTime(out[j])) })
	if len(out) > limit {
		out = out[:limit]
	}
	if out == nil {
		return []ModelDiagnosticsAttempt{}
	}
	return out
}

func modelDiagnosticsTurn(route model.AssistantModelRoute, turn model.AssistantTurn, attempts []ModelDiagnosticsAttempt) *ModelDiagnosticsTurn {
	acceptanceReason := diagnosticsAcceptanceReason(route.UserID, route.ChannelID)
	out := &ModelDiagnosticsTurn{
		TurnID: route.TurnID, Acceptance: acceptanceReason != "", AcceptanceReason: acceptanceReason,
		UserID: route.UserID, CanvasID: turn.CanvasID, State: turn.State,
		RequestedModel: route.RequestedModel, ResolvedModelKey: route.ResolvedModelKey, ResolvedModel: route.ResolvedModel,
		ChannelID: route.ChannelID, ChannelName: route.ChannelName, Protocol: route.Protocol,
		Locked: true, Undone: turn.Undone, CreatedAt: route.CreatedAt, UpdatedAt: turn.UpdatedAt,
		Attempts: []ModelDiagnosticsAttempt{},
	}
	if !turn.CreatedAt.IsZero() {
		out.CreatedAt = turn.CreatedAt
	}
	for _, attempt := range attempts {
		if attempt.TurnID == route.TurnID {
			out.Attempts = append(out.Attempts, attempt)
		}
	}
	sort.SliceStable(out.Attempts, func(i, j int) bool { return attemptTime(out.Attempts[i]).Before(attemptTime(out.Attempts[j])) })
	return out
}

func attemptTime(attempt ModelDiagnosticsAttempt) time.Time {
	if attempt.SettledAt != nil {
		return *attempt.SettledAt
	}
	return attempt.DispatchedAt
}

func quantileDuration(values []int64, q float64) int64 {
	if len(values) == 0 {
		return 0
	}
	copied := append([]int64(nil), values...)
	sort.Slice(copied, func(i, j int) bool { return copied[i] < copied[j] })
	index := int(math.Ceil(q*float64(len(copied)))) - 1
	if index < 0 {
		index = 0
	}
	if index >= len(copied) {
		index = len(copied) - 1
	}
	return copied[index]
}

func roundRate(value float64) float64 {
	return math.Round(value*10000) / 10000
}

func diagnosticsAcceptanceReason(userID, channelID string) string {
	if _, ok := builtInAcceptanceUserIDs[strings.TrimSpace(userID)]; ok {
		return "p0_test_account"
	}
	if strings.HasPrefix(strings.TrimSpace(channelID), acceptanceChannelPrefix) {
		return "fault_injection_channel"
	}
	return ""
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if strings.TrimSpace(value) != "" {
			return value
		}
	}
	return ""
}

func safeLedgerValue(value string) string {
	value = strings.TrimSpace(value)
	if value == "" || len(value) > 160 || strings.ContainsAny(value, "\r\n\x00") {
		return ""
	}
	for _, r := range value {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || strings.ContainsRune("._:@-", r) {
			continue
		}
		return ""
	}
	return value
}

func safeLedgerCode(value string) string {
	value = strings.TrimSpace(value)
	if value == "" || len(value) > 80 {
		return ""
	}
	for _, r := range value {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '_' {
			continue
		}
		return ""
	}
	return value
}
