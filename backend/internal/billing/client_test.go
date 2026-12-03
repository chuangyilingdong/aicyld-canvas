package billing

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestFactsExtractsVideoPriceDimensions(t *testing.T) {
	input := map[string]any{
		"mode": "video",
		"config": map[string]any{
			"providerModelKey":   "MiniMax-H3",
			"videoSeconds":       "15",
			"vquality":           "768P",
			"videoGenerateAudio": "false",
			"apiKey":             "must-not-leak",
		},
		"metadata": map[string]any{"source": "canvas"},
	}
	raw, _ := json.Marshal(input)
	facts := Facts(&TaskSnapshot{Type: "canvas_video", Operation: "image_to_video", Provider: "managed", Model: "logical-h3", InputJSON: string(raw)})
	if facts["modelKey"] != "MiniMax-H3" || facts["durationSeconds"] != 15 || facts["resolution"] != "768p" {
		t.Fatalf("unexpected facts: %+v", facts)
	}
	if _, leaked := facts["apiKey"]; leaked {
		t.Fatalf("facts leaked provider secret: %+v", facts)
	}
}

func TestBillableSkipsLocalExecutors(t *testing.T) {
	if Billable(&TaskSnapshot{Type: "canvas_video", Model: "MiniMax-H3", Provider: "local"}) {
		t.Fatal("local provider must not be billable")
	}
	if Billable(&TaskSnapshot{Type: "timeline_render", Model: "ffmpeg", Provider: "managed"}) {
		t.Fatal("timeline render must not be billable")
	}
	if !Billable(&TaskSnapshot{Type: "canvas_image", Model: "zhenzhen-image-g-v2.5-lowprice", Provider: "managed"}) {
		t.Fatal("managed image task should be billable")
	}
	smartFilmText, _ := json.Marshal(map[string]any{"metadata": map[string]any{"source": "smart-film-batch-worker"}})
	if !Billable(&TaskSnapshot{Type: "canvas_text", Model: "deepseek/deepseek-v4.1-flash", Provider: "managed", InputJSON: string(smartFilmText)}) {
		t.Fatal("managed smart-film text task should be billable")
	}
	if Billable(&TaskSnapshot{Type: "text", Model: "deepseek/deepseek-v4.1-flash", Provider: "managed"}) {
		t.Fatal("private text replay task must not be billable")
	}
	ordinaryCanvasText, _ := json.Marshal(map[string]any{"metadata": map[string]any{"source": "canvas-online-agent"}})
	if Billable(&TaskSnapshot{Type: "canvas_text", Model: "deepseek/deepseek-v4.1-flash", Provider: "managed", InputJSON: string(ordinaryCanvasText)}) {
		t.Fatal("ordinary canvas text must remain outside smart-film billing")
	}
}

func TestFactsEstimatesTextTokensForPreauthorization(t *testing.T) {
	raw, _ := json.Marshal(map[string]any{
		"mode": "text",
		"metadata": map[string]any{
			"source":                  "smart-film-batch-worker",
			"promptTemplateVariables": map[string]any{"章节正文": "这是一个用于文本预扣估算的中文剧本段落。"},
		},
		"textOptions": map[string]any{"maxOutputTokens": 2048},
	})
	facts := Facts(&TaskSnapshot{
		Type: "canvas_text", Operation: "storyboard", Provider: "managed",
		Model: "deepseek/deepseek-v4.1-flash", Prompt: "请拆分分镜", InputJSON: string(raw),
	})
	if facts["category"] != "text" {
		t.Fatalf("category = %v", facts["category"])
	}
	if inputTokens, ok := facts["inputTokens"].(int); !ok || inputTokens <= 0 {
		t.Fatalf("inputTokens = %v", facts["inputTokens"])
	}
	if facts["outputTokens"] != 2048 || facts["cachedInputTokens"] != 0 {
		t.Fatalf("unexpected token facts: %+v", facts)
	}
}

func TestFactsNormalizesNumericVideoResolution(t *testing.T) {
	raw, _ := json.Marshal(map[string]any{
		"config": map[string]any{"providerModelKey": "MiniMax-H3", "vquality": "1080", "videoSeconds": "15"},
	})
	facts := Facts(&TaskSnapshot{Type: "canvas_video", Provider: "managed", Model: "MiniMax-H3", InputJSON: string(raw)})
	if facts["resolution"] != "1080p" {
		t.Fatalf("resolution = %v, want 1080p", facts["resolution"])
	}
}

func TestFactsExtractsOnlyDocumentedRunningHubImageAdvancedOptions(t *testing.T) {
	raw, _ := json.Marshal(map[string]any{
		"config": map[string]any{"providerModelKey": "rh-nano-banana-2.1-t2i", "quality": "4k"},
		"metadata": map[string]any{
			"providerOptions": map[string]any{
				"runninghub-standard-image": map[string]any{
					"thinkingLevel": "high",
					"frameCount":    float64(12),
					"prompt":        "must-not-leak",
					"apiKey":        "must-not-leak",
				},
			},
		},
	})
	facts := Facts(&TaskSnapshot{Type: "canvas_image", Operation: "image", Provider: "managed", Model: "rh-nano-banana-2.1-t2i", InputJSON: string(raw)})
	advanced, ok := facts["advancedParameters"].(map[string]any)
	if !ok || advanced["thinkingLevel"] != "high" || advanced["frameCount"] != float64(12) {
		t.Fatalf("advancedParameters = %#v", facts["advancedParameters"])
	}
	if _, leaked := advanced["prompt"]; leaked {
		t.Fatalf("advancedParameters leaked prompt: %#v", advanced)
	}
	if _, leaked := advanced["apiKey"]; leaked {
		t.Fatalf("advancedParameters leaked secret: %#v", advanced)
	}
}

func TestFactsReadsPersistedPublicVideoParametersAfterCompletion(t *testing.T) {
	raw, _ := json.Marshal(map[string]any{
		"mode": "video",
		"videoParameters": map[string]any{
			"model":              "MiniMax-H3",
			"vquality":           "480p",
			"videoSeconds":       "4",
			"videoGenerateAudio": "false",
			"count":              "1",
		},
	})
	facts := Facts(&TaskSnapshot{Type: "canvas_video", Operation: "text_to_video", Provider: "managed", InputJSON: string(raw)})
	if facts["modelKey"] != "MiniMax-H3" || facts["durationSeconds"] != 4 || facts["resolution"] != "480p" || facts["outputCount"] != 1 || facts["generateAudio"] != false {
		t.Fatalf("unexpected persisted facts: %+v", facts)
	}
}

func TestFactsConvertsSourceDurationMillisecondsAsString(t *testing.T) {
	raw, _ := json.Marshal(map[string]any{
		"metadata": map[string]any{"sourceDurationMs": "5208"},
	})
	facts := Facts(&TaskSnapshot{Type: "canvas_video", Provider: "managed", Model: "Topaz-Upscale-LowPirce", InputJSON: string(raw)})
	if facts["sourceDurationSeconds"] != 5.208 {
		t.Fatalf("sourceDurationSeconds = %v, want 5.208", facts["sourceDurationSeconds"])
	}
}

func TestMainUserIDRemovesWorkspacePrefix(t *testing.T) {
	if got := mainUserID("sso_cmpz123"); got != "cmpz123" {
		t.Fatalf("main user id = %q", got)
	}
}

func TestSettleReturnsActualChargedPoints(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/internal/canvas-billing/settle" {
			t.Fatalf("path = %s", r.URL.Path)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"status":"settled","chargedPoints":3,"refundedPoints":0}`))
	}))
	defer server.Close()
	client := &Client{baseURL: server.URL, secret: "test-secret", http: server.Client()}
	settlement, err := client.Settle(context.Background(), &TaskSnapshot{BillingHoldID: "hold-1"}, "succeeded", "done")
	if err != nil {
		t.Fatal(err)
	}
	if settlement == nil || settlement.Status != "settled" || settlement.ChargedPoints != 3 {
		t.Fatalf("settlement = %+v", settlement)
	}
}

func TestBillingQuoteKeepsZeroBalance(t *testing.T) {
	raw, err := json.Marshal(BillingQuote{Enabled: true, Points: 1, Balance: 0})
	if err != nil {
		t.Fatal(err)
	}
	var payload map[string]any
	if err := json.Unmarshal(raw, &payload); err != nil {
		t.Fatal(err)
	}
	balance, ok := payload["balance"]
	if !ok || balance != float64(0) {
		t.Fatalf("zero balance must stay in the quote contract: %s", raw)
	}
}

func TestBillingBalanceUsesMainUserID(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/internal/canvas-billing/balance" {
			t.Fatalf("path = %s", r.URL.Path)
		}
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatal(err)
		}
		if body["userId"] != "cmpz123" {
			t.Fatalf("userId = %v", body["userId"])
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"enabled":true,"balance":16}`))
	}))
	defer server.Close()
	client := &Client{baseURL: server.URL, secret: "test-secret", http: server.Client()}
	balance, err := client.Balance(context.Background(), "sso_cmpz123")
	if err != nil {
		t.Fatal(err)
	}
	if balance == nil || !balance.Enabled || balance.Balance != 16 {
		t.Fatalf("balance = %+v", balance)
	}
}

func TestReserveUsesStableRouteRunIdempotencyKey(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/internal/canvas-billing/reserve" {
			t.Fatalf("path = %s", r.URL.Path)
		}
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatal(err)
		}
		if body["taskId"] != "task-1" || body["idempotencyKey"] != "task-1:2" || body["userId"] != "cmpz123" {
			t.Fatalf("unexpected reserve body: %+v", body)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"enabled":true,"holdId":"hold-1","points":3,"balance":9,"status":"reserved"}`))
	}))
	defer server.Close()
	client := &Client{baseURL: server.URL, secret: "test-secret", http: server.Client()}
	reservation, err := client.Reserve(context.Background(), "sso_cmpz123", &TaskSnapshot{
		ID: "task-1", RouteRun: 2, Type: "canvas_image", Provider: "managed", Model: "image-model",
	})
	if err != nil {
		t.Fatal(err)
	}
	if reservation == nil || reservation.HoldID != "hold-1" || reservation.Points != 3 {
		t.Fatalf("reservation = %+v", reservation)
	}
}

func TestManagedToolQuoteAndReserveUseIsolatedBillingRoutes(t *testing.T) {
	var quoteCalled, reserveCalled bool
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/internal/canvas-billing/managed-tool/quote":
			quoteCalled = true
		case "/api/internal/canvas-billing/managed-tool/reserve":
			reserveCalled = true
		default:
			t.Fatalf("unexpected billing route: %s", r.URL.Path)
		}
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatal(err)
		}
		facts, _ := body["facts"].(map[string]any)
		if facts["modelKey"] != "rhart-video/rh-upscale/enhance-frame" ||
			facts["operation"] != "media.upscale.runninghub" ||
			facts["sourceDurationMs"] != float64(15200) ||
			facts["enhancementModel"] != "high" {
			t.Fatalf("managed tool facts = %#v", facts)
		}
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/api/internal/canvas-billing/managed-tool/quote" {
			_, _ = w.Write([]byte(`{"enabled":true,"points":17,"modelKey":"rhart-video/rh-upscale/enhance-frame","balance":100,"estimatedCostCny":0.07,"pointValueYuan":0.1,"breakdown":{"sourceDurationMs":15200}}`))
		} else {
			if body["idempotencyKey"] != "operation-1:1" || body["taskId"] != "task-1" {
				t.Fatalf("managed tool reservation identity = %#v", body)
			}
			_, _ = w.Write([]byte(`{"enabled":true,"holdId":"managed-hold","points":17,"balance":83,"status":"reserved"}`))
		}
	}))
	defer server.Close()
	client := &Client{baseURL: server.URL, secret: "test-secret", http: server.Client()}
	facts := ManagedToolFacts{
		Operation: "media.upscale.runninghub", ModelKey: "rhart-video/rh-upscale/enhance-frame",
		SourceDurationMs: 15200, EnhancementModel: "high",
	}
	quote, err := client.QuoteManagedTool(context.Background(), "sso_user-1", facts)
	if err != nil || quote == nil || quote.Points != 17 {
		t.Fatalf("managed tool quote = %+v, %v", quote, err)
	}
	reservation, err := client.ReserveManagedTool(context.Background(), "sso_user-1", &TaskSnapshot{
		ID: "task-1", ClientOperationID: "operation-1", RouteRun: 1, ProjectID: "project-1",
	}, facts)
	if err != nil || reservation == nil || reservation.HoldID != "managed-hold" {
		t.Fatalf("managed tool reservation = %+v, %v", reservation, err)
	}
	if !quoteCalled || !reserveCalled {
		t.Fatalf("managed billing routes quote=%v reserve=%v", quoteCalled, reserveCalled)
	}
}

func TestAPIErrorClassification(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusPaymentRequired)
		_, _ = w.Write([]byte(`{"code":"POINTS_INSUFFICIENT","error":"积分不足"}`))
	}))
	defer server.Close()
	client := &Client{baseURL: server.URL, secret: "test-secret", http: server.Client()}
	_, err := client.Balance(context.Background(), "sso_cmpz123")
	if !IsInsufficient(err) {
		t.Fatalf("error = %v, want insufficient", err)
	}
	if IsRuleMissing(err) {
		t.Fatalf("insufficient error misclassified as missing rule: %v", err)
	}
}

func TestReservePrefersClientOperationIdempotencyKey(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatal(err)
		}
		if body["idempotencyKey"] != "op-1:2" {
			t.Fatalf("idempotencyKey = %v", body["idempotencyKey"])
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"enabled":true,"holdId":"hold-1","points":3,"balance":9,"status":"reserved"}`))
	}))
	defer server.Close()
	client := &Client{baseURL: server.URL, secret: "test-secret", http: server.Client()}
	_, err := client.Reserve(context.Background(), "user", &TaskSnapshot{
		ID: "task-1", ClientOperationID: "op-1", RouteRun: 2, Type: "canvas_image", Provider: "managed", Model: "image-model",
	})
	if err != nil {
		t.Fatal(err)
	}
}

func TestSettlementFactsDoesNotForwardDerivedVideoDefaults(t *testing.T) {
	raw, _ := json.Marshal(map[string]any{
		"mode": "video",
		"videoParameters": map[string]any{
			"model": "seedance-2.0-fast-t2v",
			"size":  "16:9",
		},
	})
	facts := SettlementFacts(&TaskSnapshot{
		Type: "canvas_video", Operation: "text_to_video", Provider: "newapi",
		Model: "aicyld-seedance::seedance-2.0-fast", InputJSON: string(raw),
	})
	for _, key := range []string{"durationSeconds", "resolution", "outputCount", "batchCount", "generateAudio"} {
		if _, exists := facts[key]; exists {
			t.Fatalf("settlement derived default %s must not overwrite reserved facts: %+v", key, facts)
		}
	}
	if facts["modelKey"] != "seedance-2.0-fast-t2v" {
		t.Fatalf("modelKey = %v", facts["modelKey"])
	}
}

func TestSettlementFactsKeepsExplicitVideoParameters(t *testing.T) {
	raw, _ := json.Marshal(map[string]any{
		"mode": "video",
		"videoParameters": map[string]any{
			"model":              "seedance-2.0-fast-t2v",
			"vquality":           "480p",
			"videoSeconds":       "4",
			"videoGenerateAudio": "false",
			"count":              "1",
		},
	})
	facts := SettlementFacts(&TaskSnapshot{
		Type: "canvas_video", Operation: "text_to_video", Provider: "newapi",
		Model: "aicyld-seedance::seedance-2.0-fast", InputJSON: string(raw),
	})
	if facts["durationSeconds"] != 4 || facts["resolution"] != "480p" || facts["outputCount"] != 1 || facts["generateAudio"] != false {
		t.Fatalf("unexpected settlement facts: %+v", facts)
	}
}

func TestFactsUsesExplicitReferenceCountsForMiniMaxAndSeedream(t *testing.T) {
	for _, modelKey := range []string{"minimax/h3-image/image-edit", "seedream-v5.5/image-to-image"} {
		t.Run(modelKey, func(t *testing.T) {
			raw, _ := json.Marshal(map[string]any{
				"mode": "image",
				"config": map[string]any{
					"providerModelKey": modelKey,
					"referenceImages":  []any{"stale-1", "stale-2", "stale-3"},
				},
				"referenceImages": []any{"one", "two", "three", "four", "five"},
			})
			facts := Facts(&TaskSnapshot{Type: "canvas_image", Provider: "managed", Model: modelKey, InputJSON: string(raw)})
			if facts["imageCount"] != 5 {
				t.Fatalf("%s imageCount = %#v, want 5", modelKey, facts["imageCount"])
			}
		})
	}
	raw, _ := json.Marshal(map[string]any{
		"config": map[string]any{
			"model":                "rh-doubao-seed-audio-1.5-generation",
			"audioDurationSeconds": "30",
		},
	})
	facts := Facts(&TaskSnapshot{Type: "canvas_audio", Provider: "managed", InputJSON: string(raw)})
	if facts["durationSeconds"] != 30 {
		t.Fatalf("audio durationSeconds = %v, want 30", facts["durationSeconds"])
	}
	raw, _ = json.Marshal(map[string]any{
		"config": map[string]any{
			"model":                "mureka-v9-song",
			"audioDurationSeconds": "60",
		},
	})
	facts = Facts(&TaskSnapshot{Type: "canvas_audio", Provider: "managed", InputJSON: string(raw)})
	if facts["durationSeconds"] == 60 {
		t.Fatalf("non-doubao audio must not use the doubao quote duration")
	}
	raw, _ = json.Marshal(map[string]any{
		"config": map[string]any{
			"model": "rh-doubao-seed-audio-1.5-separation",
		},
	})
	facts = Facts(&TaskSnapshot{Type: "canvas_audio", Provider: "managed", InputJSON: string(raw)})
	if facts["outputCount"] != 6 {
		t.Fatalf("separation outputCount = %v, want 6", facts["outputCount"])
	}
}

func TestFactsDoesNotOverReserveFromStaleConfigForEmptyReferenceSet(t *testing.T) {
	raw, _ := json.Marshal(map[string]any{
		"mode": "image",
		"config": map[string]any{
			"providerModelKey": "minimax/h3-image/text-to-image",
			"referenceImages":  []any{"stale-1", "stale-2"},
		},
		"referenceImages": []any{},
	})
	facts := Facts(&TaskSnapshot{Type: "canvas_image", Provider: "managed", Model: "minimax/h3-image/text-to-image", InputJSON: string(raw)})
	if facts["imageCount"] != 0 {
		t.Fatalf("empty explicit references must stay zero, got %#v", facts["imageCount"])
	}
}
