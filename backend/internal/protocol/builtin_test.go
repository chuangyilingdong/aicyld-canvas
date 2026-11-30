package protocol

import (
	"context"
	"encoding/json"
	"net/http"
	"reflect"
	"strings"
	"testing"
)

func TestBuiltinCatalogContainsRequestedProtocols(t *testing.T) {
	registry := Builtins()
	expected := []string{
		"chat-completion", "openai-response", "claude-api",
		"newapi", "newapi-channel-2", "xai-video", "volcengine-ark-video", "volcengine-jimeng-video", "gemini-veo", "novita-video", "minimax-video", "agnes-video",
	}
	for _, id := range expected {
		if _, ok := registry.Get(id); !ok {
			t.Fatalf("missing builtin protocol %q", id)
		}
	}
	for _, id := range []string{"openai-image", "grok-image", "volcengine-ark-image", "volcengine-jimeng-image", "openai-audio", "async-audio"} {
		if _, ok := registry.Get(id); ok {
			t.Fatalf("host builtin must not keep migrated protocol %q", id)
		}
	}
	if _, ok := registry.Resolve("openai-video"); !ok {
		t.Fatal("legacy OpenAI video alias was not registered")
	}
	available := registry.List(SurfaceUserCustomChannel, CapabilityVideo, false)
	var agnesAvailable bool
	for _, item := range available {
		if item.ID == "agnes-video" {
			agnesAvailable = true
			if !item.Enabled || !item.Installable || item.UnavailableReason != "" {
				t.Fatalf("Agnes metadata must be enabled: %#v", item)
			}
		}
	}
	if !agnesAvailable {
		t.Fatal("Agnes adapter was not selectable")
	}
	all := registry.List(SurfaceAdminSystemChannel, CapabilityVideo, true)
	var found bool
	for _, item := range all {
		if item.ID == "agnes-video" {
			found = true
			if !item.Enabled || item.UnavailableReason != "" {
				t.Fatalf("Agnes metadata must stay enabled: %#v", item)
			}
		}
	}
	if !found {
		t.Fatal("Agnes metadata was omitted from the administrator catalog")
	}
	if _, ok := registry.Get("autodl-comfyui"); ok {
		t.Fatal("AutoDL must be provided by the uploaded plugin package, not the host registry")
	}
}

func TestTextAdaptersMapRequestsAndResponses(t *testing.T) {
	cases := []struct {
		id   string
		path string
		body map[string]any
		resp string
		want string
	}{
		{"chat-completion", "/v1/chat/completions", map[string]any{"model": "gpt-test", "messages": []any{map[string]any{"role": "user", "content": "hello"}}}, `{"choices":[{"message":{"content":"chat answer"}}]}`, "chat answer"},
		{"openai-response", "/v1/responses", map[string]any{"model": "o-test", "input": "hello"}, `{"output_text":"response answer"}`, "response answer"},
		{"claude-api", "/v1/messages", map[string]any{"model": "claude-test", "max_tokens": float64(4096)}, `{"content":[{"type":"text","text":"claude answer"}]}`, "claude answer"},
	}
	for _, tc := range cases {
		t.Run(tc.id, func(t *testing.T) {
			adapter, ok := Builtins().Get(tc.id)
			if !ok {
				t.Fatal("adapter missing")
			}
			spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{Model: tc.body["model"].(string), Prompt: "hello"}})
			if err != nil {
				t.Fatal(err)
			}
			if spec.Method != http.MethodPost || spec.Path != tc.path {
				t.Fatalf("request = %#v", spec)
			}
			body, _ := json.Marshal(spec.Body)
			var got map[string]any
			if err := json.Unmarshal(body, &got); err != nil {
				t.Fatal(err)
			}
			for key, value := range tc.body {
				if key == "messages" {
					continue
				}
				if got[key] == nil {
					t.Fatalf("request missing %q: %#v", key, got)
				}
				_ = value
			}
			result, err := adapter.ParseCreate(context.Background(), []byte(tc.resp))
			if err != nil {
				t.Fatal(err)
			}
			if result.Status != StatusSucceeded || result.Result == nil || result.Result.Text != tc.want {
				t.Fatalf("result = %#v", result)
			}
		})
	}
}

func TestClaudeAdapterDeclaresAnthropicVersion(t *testing.T) {
	adapter, _ := Builtins().Get("claude-api")
	spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{Model: "claude-test", Prompt: "hello"}})
	if err != nil {
		t.Fatal(err)
	}
	if spec.Headers["anthropic-version"] != "2023-06-01" {
		t.Fatalf("headers = %#v", spec.Headers)
	}
}

func TestImageAndVideoAdaptersMapProviderShapes(t *testing.T) {
	cases := []struct {
		id, path, poll string
		request        GenerationRequest
	}{
		{"newapi", "/v1/videos", "/v1/videos/video-1", GenerationRequest{Model: "video-model", Prompt: "a clip", Duration: 6}},
		{"newapi-channel-2", "/v1/video/generations", "/v1/video/generations/video-1", GenerationRequest{Model: "video-model", Prompt: "a clip", Duration: 6, AspectRatio: "16:9"}},
		{"xai-video", "/v1/videos/generations", "/v1/videos/video-1", GenerationRequest{Model: "grok-video", Prompt: "a clip"}},
		{"volcengine-ark-video", "/api/v3/contents/generations/tasks", "/api/v3/contents/generations/tasks/video-1", GenerationRequest{Model: "seedance", Prompt: "a clip"}},
		{"volcengine-jimeng-video", "/CVSync2AsyncSubmitTask", "/CVSync2AsyncGetResult", GenerationRequest{Model: "jimeng_video", Prompt: "a clip"}},
		{"gemini-veo", "/v1beta/models/veo-test:predictLongRunning", "/v1beta/operations/video-1", GenerationRequest{Model: "veo-test", Prompt: "a clip"}},
		{"novita-video", "/v3/video/create", "/v3/async/task-result?task_id=video-1", GenerationRequest{Model: "novita", Prompt: "a clip"}},
		{"minimax-video", "/v2/video_generation", "/v2/query/video_generation/video-1", GenerationRequest{Model: "MiniMax-H3", Prompt: "a clip"}},
		{"agnes-video", "/v1/videos", "/agnesapi?video_id=video-1&model_name=agnes-video-2.5", GenerationRequest{Model: "agnes-video-2.5", Prompt: "a clip", Duration: 5}},
	}
	for _, tc := range cases {
		t.Run(tc.id, func(t *testing.T) {
			adapter, ok := Builtins().Get(tc.id)
			if !ok {
				t.Fatal("adapter missing")
			}
			create, err := adapter.BuildCreate(context.Background(), RequestContext{Request: tc.request})
			if err != nil {
				t.Fatal(err)
			}
			if create.Path != tc.path {
				t.Fatalf("create path = %q, want %q", create.Path, tc.path)
			}
			if tc.poll != "" {
				poll, err := adapter.BuildPoll(context.Background(), PollContext{Model: tc.request.Model, TaskID: "video-1"})
				if err != nil {
					t.Fatal(err)
				}
				if poll.Path != tc.poll {
					t.Fatalf("poll path = %q, want %q", poll.Path, tc.poll)
				}
			}
		})
	}
}

func TestArkVideoAdapterMapsFullModalReferences(t *testing.T) {
	adapter, ok := Builtins().Get("volcengine-ark-video")
	if !ok {
		t.Fatal("adapter missing")
	}
	spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{
		Model:  "doubao-seedance-2-0-260128",
		Prompt: "follow all references",
		Images: []MediaReference{{URL: "https://example.com/subject.png"}},
		Videos: []MediaReference{{URL: "https://example.com/motion.mp4"}},
		Audios: []MediaReference{{URL: "https://example.com/music.mp3"}},
	}})
	if err != nil {
		t.Fatal(err)
	}
	body := spec.Body.(map[string]any)
	content := body["content"].([]any)
	want := []string{"text", "image_url", "video_url", "audio_url"}
	if len(content) != len(want) {
		t.Fatalf("content = %#v", content)
	}
	for index, item := range content {
		if item.(map[string]any)["type"] != want[index] {
			t.Fatalf("content[%d] = %#v, want type %q", index, item, want[index])
		}
	}

	_, err = adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{
		Model: "doubao-seedance-2-0-260128", Prompt: "follow the soundtrack", Audios: []MediaReference{{URL: "https://example.com/music.mp3"}},
	}})
	if err == nil || !strings.Contains(err.Error(), "文本+音频") {
		t.Fatalf("audio-only combination error = %v", err)
	}
}

func TestVideoAdaptersTranslateImageRolesWithoutGuessingFromCount(t *testing.T) {
	tests := []struct {
		name string
		id   string
		role string
	}{
		{name: "newapi channel 1", id: "newapi-channel-1", role: "reference_image"},
		{name: "volcengine ark", id: "volcengine-ark-video", role: "first_frame"},
		{name: "minimax", id: "minimax-video", role: "last_frame"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			adapter, _ := Builtins().Get(test.id)
			spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{
				Model: "video-model", Prompt: "test", Duration: 5,
				Images: []MediaReference{{ID: "image-1", URL: "https://cdn.example/image.png", Role: test.role}},
			}})
			if err != nil {
				t.Fatal(err)
			}
			body, _ := json.Marshal(spec.Body)
			if !strings.Contains(string(body), `"`+test.role+`"`) {
				t.Fatalf("body does not contain role %q: %s", test.role, body)
			}
		})
	}
}

func TestXAIVideoUsesReferenceImagesEvenForOneReferenceAsset(t *testing.T) {
	adapter, _ := Builtins().Get("xai-video")
	spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{
		Model: "grok-video", Prompt: "keep the character", Images: []MediaReference{{URL: "https://cdn.example/character.png", Role: "reference_image"}},
	}})
	if err != nil {
		t.Fatal(err)
	}
	body := spec.Body.(map[string]any)
	if body["image"] != nil || body["reference_images"] == nil {
		t.Fatalf("xAI reference body = %#v", body)
	}
}

func TestStartFrameOnlyAdaptersRejectReferenceAssetSemantics(t *testing.T) {
	for _, id := range []string{"gemini-veo", "novita-video"} {
		t.Run(id, func(t *testing.T) {
			adapter, _ := Builtins().Get(id)
			_, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{
				Model: id, Prompt: "keep the character", Images: []MediaReference{{URL: "https://cdn.example/character.png", Role: "reference_image"}},
			}})
			if err == nil || !strings.Contains(err.Error(), "reference_to_video") {
				t.Fatalf("BuildCreate() error = %v", err)
			}
		})
	}
}

func TestAsyncVideoResponseNormalizesStatusAndResult(t *testing.T) {
	adapter, _ := Builtins().Get("minimax-video")
	created, err := adapter.ParseCreate(context.Background(), []byte(`{"task":{"id":"mm-1","status":"processing"}}`))
	if err != nil {
		t.Fatal(err)
	}
	if created.TaskID != "mm-1" || created.Status != StatusProcessing {
		t.Fatalf("created = %#v", created)
	}
	polled, err := adapter.ParsePoll(context.Background(), PollContext{TaskID: created.TaskID}, []byte(`{"task":{"id":"mm-1","status":"succeeded","content":{"url":"https://cdn.example/video.mp4"}}}`))
	if err != nil {
		t.Fatal(err)
	}
	if polled.Status != StatusSucceeded || polled.Result == nil || len(polled.Result.Videos) != 1 || polled.Result.Videos[0].URL != "https://cdn.example/video.mp4" {
		t.Fatalf("polled = %#v", polled)
	}
}

func TestAsyncMediaPollUsesNestedGenerationStatusAndMetadataURL(t *testing.T) {
	adapter, _ := Builtins().Get("minimax-video")
	polled, err := adapter.ParsePoll(context.Background(), PollContext{TaskID: "beef-task-1"}, []byte(`{"id":"beef-task-1","status":"in_progress","progress":100,"metadata":{"generation_status":"completed","stage":"saving","url":"https://cdn.example/beef-result.mp4"}}`))
	if err != nil {
		t.Fatal(err)
	}
	if polled.Status != StatusSucceeded || polled.Result == nil || len(polled.Result.Videos) != 1 || polled.Result.Videos[0].URL != "https://cdn.example/beef-result.mp4" {
		t.Fatalf("polled = %#v", polled)
	}
}

func TestAgnesMapsOfficialCreateAndPollContracts(t *testing.T) {
	adapter, _ := Builtins().Get("agnes-video")
	create, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{
		Model: "agnes-video-2.5", Prompt: "use the first frame", Duration: 5, Resolution: "960P", AspectRatio: "16:9",
		Images: []MediaReference{{URL: "https://cdn.example/first.png"}},
	}})
	if err != nil {
		t.Fatal(err)
	}
	body := create.Body.(map[string]any)
	if create.Path != "/v1/videos" || body["mode"] != "keyframe" || body["seconds"] != "5" || body["size"] != "960P" || body["first_frame"] != "https://cdn.example/first.png" {
		t.Fatalf("create = %#v", create)
	}
	poll, err := adapter.BuildPoll(context.Background(), PollContext{Model: "agnes-video-2.5", TaskID: "video/1"})
	if err != nil {
		t.Fatal(err)
	}
	if !poll.OriginPath || poll.Path != "/agnesapi?video_id=video%2F1&model_name=agnes-video-2.5" {
		t.Fatalf("poll = %#v", poll)
	}
	created, err := adapter.ParseCreate(context.Background(), []byte(`{"id":"task-1","video_id":"video-1","status":"queued"}`))
	if err != nil || created.TaskID != "video-1" || created.Status != StatusPending {
		t.Fatalf("created = %#v, err = %v", created, err)
	}
	completed, err := adapter.ParsePoll(context.Background(), PollContext{TaskID: "video-1"}, []byte(`{"video_id":"video-1","status":"completed","metadata":{"url":"https://cdn.example/result.mp4"}}`))
	if err != nil || completed.Status != StatusSucceeded || completed.Result == nil || completed.Result.Videos[0].URL != "https://cdn.example/result.mp4" {
		t.Fatalf("completed = %#v, err = %v", completed, err)
	}
	completedV20, err := adapter.ParsePoll(context.Background(), PollContext{TaskID: "video-2"}, []byte(`{"id":"video-2","status":"completed","url":"https://cdn.example/v20-result.mp4"}`))
	if err != nil || completedV20.Status != StatusSucceeded || completedV20.Result == nil || completedV20.Result.Videos[0].URL != "https://cdn.example/v20-result.mp4" {
		t.Fatalf("completed v2.0 = %#v, err = %v", completedV20, err)
	}
	failed, err := adapter.ParsePoll(context.Background(), PollContext{TaskID: "video-1"}, []byte(`{"video_id":"video-1","status":"failed","error":{"message":"quota exceeded"}}`))
	if err != nil || failed.Status != StatusFailed || failed.Message != "quota exceeded" {
		t.Fatalf("failed = %#v, err = %v", failed, err)
	}
}

func TestAgnesVideo25SeparatesHistoricalPixelSizeFromResolutionTier(t *testing.T) {
	adapter, _ := Builtins().Get("agnes-video")
	create, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{
		Model: "agnes-video-2.5", Prompt: "test", Duration: 5, Resolution: "720", AspectRatio: "1280x720",
	}})
	if err != nil {
		t.Fatalf("BuildCreate() error = %v", err)
	}
	body := create.Body.(map[string]any)
	if body["size"] != "720P" || body["aspect_ratio"] != "16:9" {
		t.Fatalf("Agnes normalized body = %#v", body)
	}
	if body["size"] == "1280x720" {
		t.Fatalf("Agnes size must be a resolution tier: %#v", body)
	}
}

func TestAgnesFlashRejectsUnsupportedOfficialInputs(t *testing.T) {
	adapter, _ := Builtins().Get("agnes-video")
	_, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{Model: "agnes-video-2.5-flash", Prompt: "test", Duration: 5, Resolution: "2K"}})
	if err == nil || !strings.Contains(err.Error(), "720P") {
		t.Fatalf("resolution error = %v", err)
	}
	_, err = adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{Model: "agnes-video-2.5-flash", Prompt: "test", Duration: 5, Videos: []MediaReference{{URL: "https://cdn.example/reference.mp4"}}}})
	if err == nil || !strings.Contains(err.Error(), "不支持参考视频") {
		t.Fatalf("video error = %v", err)
	}
}

func TestAgnesVideo25UsesRequestedReferenceOperationForSingleImage(t *testing.T) {
	adapter, _ := Builtins().Get("agnes-video")
	spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{
		Model: "agnes-video-2.5", Prompt: "use it as a style reference", Duration: 5, Resolution: "720P", AspectRatio: "16:9",
		Operation: "reference_to_video", Images: []MediaReference{{URL: "https://cdn.example/reference.png"}},
	}})
	if err != nil {
		t.Fatalf("BuildCreate() error = %v", err)
	}
	body := spec.Body.(map[string]any)
	if body["mode"] != "reference" || body["images"] == nil || body["first_frame"] != nil {
		t.Fatalf("Agnes reference body = %#v", body)
	}
}

func TestAgnesVideo25AllowsCustomDuration(t *testing.T) {
	adapter, _ := Builtins().Get("agnes-video")
	spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{
		Model: "agnes-video-2.5", Prompt: "long clip", Duration: 30, Resolution: "720P", AspectRatio: "16:9",
	}})
	if err != nil {
		t.Fatalf("BuildCreate() error = %v", err)
	}
	body := spec.Body.(map[string]any)
	if body["seconds"] != "30" {
		t.Fatalf("Agnes seconds = %#v, want \"30\"", body["seconds"])
	}
}

func TestDeclarativeManifestMapsFieldsAndResponses(t *testing.T) {
	manifest := []byte(`{
			"apiVersion":"beeftv.plugin/v1",
			"id":"example-video","version":"1.0.0","name":"Example Video","author":"Example","documentation":"# Example Video",
		"contributes":{"providers":[{"id":"example-video","label":"Example Video","capabilities":["video"],"scopes":["admin.system-channel","user.custom-channel"],"create":{"method":"POST","path":"/v1/tasks","fields":{"model":"request.model","input.prompt":"request.prompt","input.seconds":"request.duration"}},"poll":{"method":"GET","path":"/v1/tasks/{{taskId}}"},"response":{"taskIdPaths":["id","data.id"],"statusPaths":["status","data.status"],"resultPaths":["result.video_url","data.result.video_url"],"resultKind":"video"}}]}
	}`)
	adapter, err := LoadManifest(manifest)
	if err != nil {
		t.Fatal(err)
	}
	create, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{Model: "example", Prompt: "hello", Duration: 5}})
	if err != nil {
		t.Fatal(err)
	}
	if create.Path != "/v1/tasks" || create.Method != http.MethodPost {
		t.Fatalf("create = %#v", create)
	}
	body, _ := json.Marshal(create.Body)
	var got map[string]any
	if err := json.Unmarshal(body, &got); err != nil {
		t.Fatal(err)
	}
	input := got["input"].(map[string]any)
	if input["prompt"] != "hello" || input["seconds"].(float64) != 5 {
		t.Fatalf("body = %#v", got)
	}
	poll, err := adapter.BuildPoll(context.Background(), PollContext{Model: "example", TaskID: "task-1"})
	if err != nil {
		t.Fatal(err)
	}
	if poll.Path != "/v1/tasks/task-1" {
		t.Fatalf("poll = %#v", poll)
	}
	result, err := adapter.ParsePoll(context.Background(), PollContext{TaskID: "task-1"}, []byte(`{"data":{"id":"task-1","status":"succeeded","result":{"video_url":"https://cdn.example/clip.mp4"}}}`))
	if err != nil {
		t.Fatal(err)
	}
	if result.Status != StatusSucceeded || result.Result == nil || len(result.Result.Videos) != 1 || result.Result.Videos[0].URL != "https://cdn.example/clip.mp4" {
		t.Fatalf("result = %#v", result)
	}
}

func TestDeclarativeManifestSupportsMediaPathsTransformsAndErrors(t *testing.T) {
	manifest := []byte(`{
		"apiVersion":"beeftv.plugin/v1",
		"id":"declarative-expression-test","version":"1.0.0","name":"Declarative Expression Test","author":"Test","documentation":"# Declarative Expression Test",
		"contributes":{"providers":[{"id":"declarative-expression-test","label":"Declarative Expression Test","capabilities":["video"],"scopes":["canvas"],"create":{"method":"POST","path":"/tasks","fields":{"resolution":"request.resolution|lower","ref_image_0":"request.images.0.url","ref_image_1":"request.images.1.url"}},"response":{"errorPaths":["code"],"messagePaths":["msg"]}}]}
	}`)
	adapter, err := LoadManifest(manifest)
	if err != nil {
		t.Fatal(err)
	}
	spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{Resolution: "768P", Images: []MediaReference{{URL: "https://cdn.example/one.png"}}}})
	if err != nil {
		t.Fatal(err)
	}
	body := spec.Body.(map[string]any)
	if body["resolution"] != "768p" || body["ref_image_0"] != "https://cdn.example/one.png" {
		t.Fatalf("mapped body = %#v", body)
	}
	if _, exists := body["ref_image_1"]; exists {
		t.Fatalf("empty media path was not omitted: %#v", body)
	}
	failed, err := adapter.ParseCreate(context.Background(), []byte(`{"code":"RequestParameterIsWrong","msg":"invalid resolution"}`))
	if err != nil || failed.Status != StatusFailed || failed.Message != "invalid resolution" {
		t.Fatalf("failed response = %#v, err = %v", failed, err)
	}
}

func TestDeclarativeManifestKeepsLegacyVideoResolutionTransformCompatible(t *testing.T) {
	tests := map[string]string{
		"768":   "768p",
		"768P":  "768p",
		"768P横": "768p横",
	}
	for input, expected := range tests {
		if actual := applyManifestTransform(input, "video-resolution", GenerationRequest{}); actual != expected {
			t.Errorf("legacy video resolution transform %q = %#v, want %q", input, actual, expected)
		}
	}
}

func TestDeclarativeManifestRequiresDocumentation(t *testing.T) {
	manifest := Manifest{
		APIVersion: "v1",
		Metadata: Metadata{
			ID: "missing-docs", Version: "1.0.0", Name: "Missing Docs",
			Categories: []Capability{CapabilityVideo},
			Scopes:     []Surface{SurfaceAdminSystemChannel},
		},
		Create: ManifestOperation{Method: http.MethodPost, Path: "/v1/tasks"},
	}
	if err := ValidateManifest(manifest); err == nil {
		t.Fatal("manifest without documentation was accepted")
	}
}

func TestBuiltinDocumentationMatchesTextRequestShape(t *testing.T) {
	cases := []struct {
		id, mapping, requestField string
	}{
		{"chat-completion", "messages[0].content", `"messages"`},
		{"openai-response", "input", `"input"`},
		{"claude-api", "messages[0].content", `"messages"`},
	}
	for _, tc := range cases {
		t.Run(tc.id, func(t *testing.T) {
			adapter, ok := Builtins().Get(tc.id)
			if !ok {
				t.Fatal("adapter missing")
			}
			metadata := adapter.Metadata()
			AttachDocumentation(&metadata)
			if !strings.Contains(metadata.Documentation, tc.mapping) || !strings.Contains(metadata.Documentation, tc.requestField) {
				t.Fatalf("documentation does not match request shape:\n%s", metadata.Documentation)
			}
		})
	}
}

func TestEveryBuiltinHasDetailedDocumentation(t *testing.T) {
	requiredSections := []string{"## 接口", "## 模型", "## 参数", "## 官方", "## 宿主运行时合同"}
	for _, metadata := range Builtins().List("", "", true) {
		t.Run(metadata.ID, func(t *testing.T) {
			AttachDocumentation(&metadata)
			document := metadata.Documentation
			if len([]rune(document)) < 900 {
				t.Fatalf("documentation is too short: %d runes", len([]rune(document)))
			}
			for _, section := range requiredSections {
				if !strings.Contains(document, section) {
					t.Errorf("documentation is missing section %q", section)
				}
			}
			for _, operation := range []string{metadata.Create, metadata.Poll} {
				parts := strings.SplitN(operation, " ", 2)
				if len(parts) == 2 && !strings.Contains(document, parts[1]) {
					t.Errorf("documentation is missing operation path %q", parts[1])
				}
			}
			for _, parameter := range metadata.Parameters {
				if !strings.Contains(document, "`"+parameter.Name+"`") {
					t.Errorf("documentation is missing parameter %q", parameter.Name)
				}
			}
			if strings.Contains(document, "{{") {
				t.Errorf("documentation contains an unresolved template marker")
			}
		})
	}
}

func TestImageResponseKeepsBase64AsDataURL(t *testing.T) {
	adapter := officialPackageAdapter(t, "openai-images.beeftv-plugin", "openai-image")
	result, err := adapter.ParseCreate(context.Background(), []byte(`{"data":[{"b64_json":"aW1hZ2U="}]}`))
	if err != nil {
		t.Fatal(err)
	}
	if result.Result == nil || len(result.Result.Images) != 1 || result.Result.Images[0].URL != "" || result.Result.Images[0].DataURL != "data:image/png;base64,aW1hZ2U=" {
		t.Fatalf("images = %#v", result.Result)
	}
}

func TestOpenAIImagesEditUsesMultipartInlineImageReferences(t *testing.T) {
	adapter := officialPackageAdapter(t, "openai-images.beeftv-plugin", "openai-image")
	if adapter.Metadata().RequiresPublicMediaURLs {
		t.Fatal("OpenAI Images edits must keep local resources inline for multipart upload")
	}
	spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{
		Model:  "gpt-image-2.5",
		Prompt: "combine both references",
		Images: []MediaReference{
			{DataURL: "data:image/png;base64,b25l", MIMEType: "image/png", Role: "edit_source", Order: 0},
			{DataURL: "data:image/png;base64,dHdv", MIMEType: "image/png", Role: "edit_source", Order: 1},
			{DataURL: "data:image/png;base64,bWFzaw==", MIMEType: "image/png", Role: "mask", Order: 2},
		},
	}})
	if err != nil {
		t.Fatal(err)
	}
	if spec.Path != "/v1/images/edits" || spec.ContentType != "multipart/form-data" || len(spec.Files) != 3 {
		t.Fatalf("edit request = path:%q contentType:%q files:%#v", spec.Path, spec.ContentType, spec.Files)
	}
	body, ok := spec.Body.(map[string]any)
	if !ok {
		t.Fatalf("body = %#v", spec.Body)
	}
	for index, want := range []string{"image", "image", "mask"} {
		if spec.Files[index].Name != want || spec.Files[index].Reference.DataURL == "" {
			t.Fatalf("files[%d] = %#v, want inline %q part", index, spec.Files[index], want)
		}
	}
	if _, exists := body["response_format"]; exists {
		t.Fatalf("response_format should not be sent by default: %#v", body["response_format"])
	}
}

func TestAsyncMediaPollKeepsResultKind(t *testing.T) {
	cases := []struct {
		packageName, id, payload, want string
	}{
		{"volcengine-jimeng-image.beeftv-plugin", "volcengine-jimeng-image", `{"data":{"status":"completed","image_urls":["https://cdn.example/image.png"]}}`, "image"},
		{"async-audio.beeftv-plugin", "async-audio", `{"id":"audio-1","status":"completed","audio_url":"https://cdn.example/audio.mp3"}`, "audio"},
		{"", "minimax-video", `{"task":{"id":"video-1","status":"succeeded","content":{"url":"https://cdn.example/video.mp4"}}}`, "video"},
	}
	for _, tc := range cases {
		t.Run(tc.id, func(t *testing.T) {
			var adapter Adapter
			var ok bool
			if tc.packageName != "" {
				adapter = officialPackageAdapter(t, tc.packageName, tc.id)
			} else {
				adapter, ok = Builtins().Get(tc.id)
				if !ok {
					t.Fatal("adapter missing")
				}
			}
			result, err := adapter.ParsePoll(context.Background(), PollContext{TaskID: "fallback"}, []byte(tc.payload))
			if err != nil {
				t.Fatal(err)
			}
			if result.Status != StatusSucceeded || result.Result == nil {
				t.Fatalf("result = %#v", result)
			}
			switch tc.want {
			case "image":
				if len(result.Result.Images) != 1 || len(result.Result.Videos) != 0 || len(result.Result.Audios) != 0 {
					t.Fatalf("media = %#v", result.Result)
				}
			case "audio":
				if len(result.Result.Audios) != 1 || len(result.Result.Images) != 0 || len(result.Result.Videos) != 0 {
					t.Fatalf("media = %#v", result.Result)
				}
			case "video":
				if len(result.Result.Videos) != 1 || len(result.Result.Images) != 0 || len(result.Result.Audios) != 0 {
					t.Fatalf("media = %#v", result.Result)
				}
			}
		})
	}
}

func TestGeminiVeoParsesLongRunningOperation(t *testing.T) {
	adapter, _ := Builtins().Get("gemini-veo")
	created, err := adapter.ParseCreate(context.Background(), []byte(`{"name":"operations/veo-1"}`))
	if err != nil {
		t.Fatal(err)
	}
	if created.TaskID != "operations/veo-1" || created.Status != StatusPending {
		t.Fatalf("created = %#v", created)
	}

	result, err := adapter.ParsePoll(context.Background(), PollContext{TaskID: created.TaskID}, []byte(`{
		"name":"operations/veo-1",
		"done":true,
		"response":{"generateVideoResponse":{"generatedSamples":[{"video":{"uri":"https://cdn.example/veo.mp4"}}]}}
	}`))
	if err != nil {
		t.Fatal(err)
	}
	if result.Status != StatusSucceeded || result.Result == nil || len(result.Result.Videos) != 1 || result.Result.Videos[0].URL != "https://cdn.example/veo.mp4" {
		t.Fatalf("result = %#v", result)
	}
}

func TestAsyncMediaPollRejectsUnsupportedCapability(t *testing.T) {
	if _, err := parseAsyncMediaPoll(PollContext{TaskID: "task-1"}, map[string]any{"status": "completed"}, CapabilityText); err == nil {
		t.Fatal("text capability was accepted by async media parser")
	}
}

func TestRunningHubSeedreamImageNormalizesInheritedVideoResolution(t *testing.T) {
	adapter, _ := Builtins().Get("runninghub-standard-image")
	spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{
		Capability:  CapabilityImage,
		Model:       "seedream-v5-pro/text-to-image",
		Prompt:      "a red apple",
		AspectRatio: "16:9",
		Resolution:  "720p",
	}})
	if err != nil {
		t.Fatal(err)
	}
	body := object(spec.Body)
	if body["resolution"] != "1k" {
		t.Fatalf("Seedream inherited resolution = %#v", body["resolution"])
	}
}

func TestRunningHubTieredImagesNormalizeLegacyResolution(t *testing.T) {
	adapter, _ := Builtins().Get("runninghub-standard-image")
	cases := []struct {
		name       string
		model      string
		resolution string
		quality    string
		want       string
	}{
		{name: "gpt 2.5 inherited video default", model: "rhart-image-g-2.5-official-token/sunburst/text-to-image", resolution: "720", want: "1k"},
		{name: "gpt 2.5 preserves explicit 4k", model: "rhart-image-g-2.5-official-token/flare/text-to-image", resolution: "4k", want: "4k"},
		{name: "nano banana uses selected quality tier", model: "rhart-image-n-nb21-official/text-to-image", resolution: "720", quality: "2k", want: "2k"},
		{name: "nano banana normalizes inherited video default", model: "rhart-image-n-nb21-official/text-to-image", resolution: "720p", quality: "auto", want: "1k"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{
				Capability:  CapabilityImage,
				Model:       tc.model,
				Prompt:      "test",
				AspectRatio: "1:1",
				Resolution:  tc.resolution,
				Quality:     tc.quality,
			}})
			if err != nil {
				t.Fatal(err)
			}
			if got := object(spec.Body)["resolution"]; got != tc.want {
				t.Fatalf("resolution = %#v, want %q", got, tc.want)
			}
		})
	}
}

func TestRunningHubLayerUsesResolutionTierWithoutAspectRatio(t *testing.T) {
	adapter, _ := Builtins().Get("runninghub-standard-image")
	spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{
		Capability:  CapabilityImage,
		Model:       "seedream-v5.5/layer-decomposition",
		Prompt:      "分层",
		AspectRatio: "16:9",
		Quality:     "1.5k",
		Resolution:  "720p",
		Images:      []MediaReference{{URL: "https://media.example/source.png"}},
	}})
	if err != nil {
		t.Fatal(err)
	}
	body := object(spec.Body)
	if body["resolution"] != "1.5k" || body["aspectRatio"] != nil || body["width"] != nil || body["height"] != nil {
		t.Fatalf("layer body = %#v", body)
	}
}

func TestRunningHubMiniMaxImageEditUsesImageURLObjects(t *testing.T) {
	adapter, _ := Builtins().Get("runninghub-standard-image")
	spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{
		Capability:  CapabilityImage,
		Model:       "minimax/h3-image/image-edit",
		Prompt:      "replace the background",
		AspectRatio: "1024x1024",
		Images: []MediaReference{
			{URL: "https://media.example/source.png", Role: "edit_source"},
		},
	}})
	if err != nil {
		t.Fatal(err)
	}
	body := object(spec.Body)
	images, ok := body["imageUrls"].([]map[string]string)
	if !ok || len(images) != 1 || images[0]["imageUrl"] != "https://media.example/source.png" {
		t.Fatalf("imageUrls = %#v", body["imageUrls"])
	}
}

func TestRunningHubSeedream55ImageUsesEndpointSpecificFields(t *testing.T) {
	adapter, _ := Builtins().Get("runninghub-standard-image")
	textSpec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{
		Capability:   CapabilityImage,
		Model:        "seedream-v5.5/text-to-image",
		Prompt:       "a red apple",
		AspectRatio:  "2048x1152",
		Resolution:   "2k",
		OutputFormat: "png",
	}})
	if err != nil {
		t.Fatal(err)
	}
	textBody := object(textSpec.Body)
	if textBody["width"] != 2048 || textBody["height"] != 1152 || textBody["outputFormat"] != "png" {
		t.Fatalf("v5.5 text body = %#v", textBody)
	}

	imageSpec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{
		Capability:  CapabilityImage,
		Model:       "seedream-v5.5/image-to-image",
		Prompt:      "keep the subject",
		AspectRatio: "1024x1024",
		Images:      []MediaReference{{URL: "https://media.example/source.png"}},
	}})
	if err != nil {
		t.Fatal(err)
	}
	imageBody := object(imageSpec.Body)
	images, ok := imageBody["imageUrls"].([]string)
	if !ok || len(images) != 1 || images[0] != "https://media.example/source.png" {
		t.Fatalf("v5.5 imageUrls = %#v", imageBody["imageUrls"])
	}
}

func TestRunningHubYouchuanUsesDocumentedGenerationFields(t *testing.T) {
	adapter, _ := Builtins().Get("runninghub-standard-image")
	spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{
		Capability:   CapabilityImage,
		Model:        "youchuan/text-to-image-v8.2-fast",
		Prompt:       "a quiet tea bowl",
		AspectRatio:  "9:16",
		Quality:      "3",
		OutputFormat: "png",
		Images: []MediaReference{
			{URL: "https://media.example/source.png"},
			{URL: "https://media.example/style.png"},
		},
	}})
	if err != nil {
		t.Fatal(err)
	}
	body := object(spec.Body)
	if body["aspectRatio"] != "9:16" || body["quality"] != "3" || body["hd"] != false {
		t.Fatalf("Youchuan body = %#v", body)
	}
	if body["imageUrl"] != "https://media.example/source.png" || body["sref"] != "https://media.example/style.png" {
		t.Fatalf("Youchuan references = %#v", body)
	}
	for _, unsupported := range []string{"outputFormat", "n", "imageUrls"} {
		if body[unsupported] != nil {
			t.Fatalf("Youchuan body unexpectedly contains %s: %#v", unsupported, body)
		}
	}
}

func TestRunningHubSeedanceFlashImageVideoForcesAdaptiveRatio(t *testing.T) {
	adapter, _ := Builtins().Get("runninghub-standard-video")
	spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{
		Capability:  CapabilityVideo,
		Model:       "bytedance/seedance-2.5-flash-token/image-to-video",
		Prompt:      "animate",
		AspectRatio: "16:9",
		Resolution:  "480p",
		Duration:    4,
		Images: []MediaReference{
			{URL: "https://media.example/source.png", Role: "first_frame"},
		},
	}})
	if err != nil {
		t.Fatal(err)
	}
	body := object(spec.Body)
	if body["ratio"] != "adaptive" {
		t.Fatalf("ratio = %#v", body["ratio"])
	}
}

func TestRunningHubSeedanceMediaVideoEnablesRealPersonAssets(t *testing.T) {
	adapter, _ := Builtins().Get("runninghub-standard-video")
	for _, model := range []string{
		"rhart-video/sparkvideo-2.0/image-to-video",
		"rhart-video/sparkvideo-2.0/multimodal-video",
		"rhart-video/sparkvideo-2.0-fast/image-to-video",
		"rhart-video/sparkvideo-2.0-fast/multimodal-video",
		"rhart-video/sparkvideo-2.0-mini/image-to-video",
		"rhart-video/sparkvideo-2.0-mini/multimodal-video",
		"bytedance/seedance-2.5-token/image-to-video",
		"bytedance/seedance-2.5-token/multimodal-video",
		"bytedance/seedance-2.5-flash-token/image-to-video",
		"bytedance/seedance-2.5-flash-token/multimodal-video",
	} {
		t.Run(model, func(t *testing.T) {
			spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{
				Capability: CapabilityVideo,
				Model:      model,
				Prompt:     "animate the portrait",
				Images: []MediaReference{
					{URL: "https://media.example/source.png", Role: "first_frame"},
				},
			}})
			if err != nil {
				t.Fatal(err)
			}
			body := object(spec.Body)
			if body["realPersonMode"] != true {
				t.Fatalf("realPersonMode = %#v", body["realPersonMode"])
			}
			slots, ok := body["conversionSlots"].([]string)
			if !ok || len(slots) != 1 || slots[0] != "all" {
				t.Fatalf("conversionSlots = %#v", body["conversionSlots"])
			}
		})
	}
}

func TestRunningHubSeedanceRealPersonFieldsAllowProviderOverrides(t *testing.T) {
	adapter, _ := Builtins().Get("runninghub-standard-video")
	spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{
		Capability: CapabilityVideo,
		Model:      "bytedance/seedance-2.5-token/image-to-video",
		Prompt:     "animate the portrait",
		Images: []MediaReference{
			{URL: "https://media.example/source.png", Role: "first_frame"},
		},
		ProviderOptions: map[string]map[string]any{
			"runninghub-standard-video": {
				"realPersonMode":  false,
				"conversionSlots": []any{"firstFrameUrl"},
			},
		},
	}})
	if err != nil {
		t.Fatal(err)
	}
	body := object(spec.Body)
	if body["realPersonMode"] != false {
		t.Fatalf("realPersonMode override = %#v", body["realPersonMode"])
	}
	slots, ok := body["conversionSlots"].([]any)
	if !ok || len(slots) != 1 || slots[0] != "firstFrameUrl" {
		t.Fatalf("conversionSlots override = %#v", body["conversionSlots"])
	}
}

func TestRunningHubSeedanceRealPersonFieldsStayOffUnsupportedEndpoints(t *testing.T) {
	adapter, _ := Builtins().Get("runninghub-standard-video")
	for _, model := range []string{
		"rhart-video/sparkvideo-2.0/text-to-video",
		"bytedance/seedance-2.5-token/text-to-video",
		"seedance-v1.5-pro/image-to-video",
	} {
		t.Run(model, func(t *testing.T) {
			spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{
				Capability: CapabilityVideo,
				Model:      model,
				Prompt:     "animate a scene",
				Images: []MediaReference{
					{URL: "https://media.example/source.png", Role: "first_frame"},
				},
			}})
			if err != nil {
				t.Fatal(err)
			}
			body := object(spec.Body)
			if body["realPersonMode"] != nil || body["conversionSlots"] != nil {
				t.Fatalf("unsupported endpoint gained real-person fields: %#v", body)
			}
		})
	}
}

func TestRunningHubUpscaleUsesDocumentedPayload(t *testing.T) {
	adapter, _ := Builtins().Get("runninghub-standard-video")
	request := GenerationRequest{
		Capability: CapabilityVideo,
		Model:      "rhart-video/rh-upscale/enhance-frame",
		Resolution: "4K",
		Videos:     []MediaReference{{URL: "https://media.example/source.mp4"}},
	}
	spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: request})
	if err != nil {
		t.Fatal(err)
	}
	body := object(spec.Body)
	if spec.Path != "/openapi/v2/rhart-video/rh-upscale/enhance-frame" ||
		body["fileUrl"] != "https://media.example/source.mp4" || body["model"] != "max" ||
		body["resolution"] != "4k" || body["outputFps"] != "1x" {
		t.Fatalf("upscale request = %#v", spec)
	}
	if body["videoUrl"] != nil || body["targetResolution"] != nil || body["prompt"] != nil {
		t.Fatalf("unexpected upscale parameters: %#v", body)
	}
	request.Videos = nil
	if _, err := adapter.BuildCreate(context.Background(), RequestContext{Request: request}); err == nil {
		t.Fatal("upscale without a source video was accepted")
	}
}

func TestRunningHubLegacyVideoUpscalerUsesDocumentedPayload(t *testing.T) {
	adapter, _ := Builtins().Get("runninghub-standard-video")
	request := GenerationRequest{
		Capability: CapabilityVideo,
		Model:      "rhart-video/video-upscaler",
		Resolution: "2k",
		Videos:     []MediaReference{{URL: "https://media.example/source.mp4"}},
	}
	spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: request})
	if err != nil {
		t.Fatal(err)
	}
	body := object(spec.Body)
	if spec.Path != "/openapi/v2/rhart-video/video-upscaler" ||
		body["videoUrl"] != "https://media.example/source.mp4" || body["targetResolution"] != "2k" {
		t.Fatalf("legacy upscaler request = %#v", spec)
	}
	if body["prompt"] != nil || body["fileUrl"] != nil || body["model"] != nil {
		t.Fatalf("unexpected legacy upscaler parameters: %#v", body)
	}
	request.Videos = nil
	if _, err := adapter.BuildCreate(context.Background(), RequestContext{Request: request}); err == nil {
		t.Fatal("legacy upscaler without a source video was accepted")
	}
}

func TestRunningHubTopazImageUpscaleUsesDocumentedPayload(t *testing.T) {
	adapter, _ := Builtins().Get("runninghub-standard-image")
	request := GenerationRequest{
		Capability: CapabilityImage,
		Model:      "topazlabs/image-upscale-standard-v2",
		Images:     []MediaReference{{URL: "https://media.example/source.png", Role: "edit_source"}},
		Extra:      map[string]any{"upscaleScale": "4x"},
	}
	spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: request})
	if err != nil {
		t.Fatal(err)
	}
	body := object(spec.Body)
	if spec.Path != "/openapi/v2/topazlabs/image-upscale-standard-v2" ||
		body["imageUrl"] != "https://media.example/source.png" || body["scale"] != "4x" {
		t.Fatalf("image upscale request = %#v", spec)
	}
	if body["prompt"] != nil || body["imageUrls"] != nil || body["outputFormat"] != nil {
		t.Fatalf("unexpected image upscale parameters: %#v", body)
	}
	request.Extra["upscaleScale"] = "3x"
	if _, err := adapter.BuildCreate(context.Background(), RequestContext{Request: request}); err == nil {
		t.Fatal("unsupported image upscale factor was accepted")
	}
}

func TestRunningHubSeedreamImageEnhanceUsesDocumentedPayload(t *testing.T) {
	adapter, _ := Builtins().Get("runninghub-standard-image")
	request := GenerationRequest{
		Capability:   CapabilityImage,
		Model:        "seedream-v5.5/image-to-image",
		Prompt:       "仅提升清晰度和细节，不改变主体与构图",
		AspectRatio:  "1920x1080",
		OutputFormat: "png",
		Images:       []MediaReference{{URL: "https://media.example/source.png"}},
	}
	spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: request})
	if err != nil {
		t.Fatal(err)
	}
	body := object(spec.Body)
	images, _ := body["imageUrls"].([]string)
	if spec.Path != "/openapi/v2/seedream-v5.5/image-to-image" || len(images) != 1 ||
		images[0] != "https://media.example/source.png" || body["width"] != 1920 || body["height"] != 1080 ||
		body["outputFormat"] != "png" || body["prompt"] != request.Prompt {
		t.Fatalf("seedream image enhance request = %#v", spec)
	}
}

func TestRunningHubSubtitleEraseUsesDocumentedPayload(t *testing.T) {
	adapter, _ := Builtins().Get("runninghub-standard-video")
	for _, endpoint := range []string{"volc-subtitle-erase/video", "volc-subtitle-erase-pro/video"} {
		request := GenerationRequest{
			Capability: CapabilityVideo,
			Model:      endpoint,
			Prompt:     "视频去字幕",
			Videos:     []MediaReference{{URL: "https://media.example/source.mp4"}},
			Extra:      map[string]any{"idempotencyKey": "submission-key"},
		}
		spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: request})
		if err != nil {
			t.Fatal(err)
		}
		body := object(spec.Body)
		if spec.Path != "/openapi/v2/"+endpoint || body["videoUrl"] != "https://media.example/source.mp4" || body["prompt"] != nil || body["clientToken"] != "submission-key" {
			t.Fatalf("subtitle erase request = %#v", spec)
		}
		if strings.Contains(endpoint, "-pro") && (body["eraseType"] != "subtitle" || body["encodeMode"] != "size") {
			t.Fatalf("subtitle erase options = %#v", body)
		}
		request.Videos = nil
		if _, err := adapter.BuildCreate(context.Background(), RequestContext{Request: request}); err == nil {
			t.Fatalf("%s accepted a missing source video", endpoint)
		}
	}
}

func TestOpenAIChatAdapterAttachesVideoReference(t *testing.T) {
	adapter, _ := Builtins().Get("chat-completion")
	spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{
		Capability: CapabilityText,
		Model:      "qwen/qwen3.8-omni-flash",
		Prompt:     "反推这段视频的镜头、动作和环境",
		Videos:     []MediaReference{{URL: "https://media.example/reference.mp4"}},
	}})
	if err != nil {
		t.Fatal(err)
	}
	messages, ok := object(spec.Body)["messages"].([]any)
	if !ok || len(messages) != 1 {
		t.Fatalf("messages = %#v", object(spec.Body)["messages"])
	}
	content, ok := object(messages[0])["content"].([]any)
	if !ok || len(content) != 2 {
		t.Fatalf("chat content = %#v", object(messages[0])["content"])
	}
	videoPart := object(content[1])
	videoURL := object(videoPart["video_url"])
	if videoPart["type"] != "video_url" || videoURL["url"] != "https://media.example/reference.mp4" {
		t.Fatalf("video content part = %#v", content[1])
	}
}

func TestRunningHubLatestVideoEditAndExtendPayloads(t *testing.T) {
	adapter, _ := Builtins().Get("runninghub-standard-video")
	for _, tc := range []struct {
		name      string
		endpoint  string
		operation string
		wantType  string
		wantDur   string
	}{
		{"seedance edit", "bytedance/seedance-2.5-token/multimodal-video", "inpaint", "edit", "-1"},
		{"seedance extend", "bytedance/seedance-2.5-token/multimodal-video", "extend", "extend", "8"},
		{"wan edit", "alibaba/wan-2.7/video-edit", "inpaint", "", "8"},
		{"wan extend", "alibaba/wan-2.7/video-extend", "extend", "", "8"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{
				Capability:  CapabilityVideo,
				Model:       tc.endpoint,
				Prompt:      "继续动作并保持人物一致",
				Operation:   tc.operation,
				AspectRatio: "16:9",
				Resolution:  "720p",
				Duration:    8,
				Videos:      []MediaReference{{URL: "https://media.example/source.mp4"}},
			}})
			if err != nil {
				t.Fatal(err)
			}
			body := object(spec.Body)
			if tc.wantType != "" && body["omniReferenceTaskType"] != tc.wantType {
				t.Fatalf("task type = %#v, body=%#v", body["omniReferenceTaskType"], body)
			}
			if strings.Contains(tc.endpoint, "seedance-2.5") {
				if body["ratio"] != "adaptive" || body["duration"] != tc.wantDur {
					t.Fatalf("seedance operation fields = %#v", body)
				}
			} else if body["videoUrl"] != "https://media.example/source.mp4" || body["duration"] != tc.wantDur {
				t.Fatalf("wan operation fields = %#v", body)
			}
			if strings.Contains(tc.endpoint, "wan-2.7") {
				if _, exists := body["seed"]; exists {
					t.Fatalf("wan 2.7 must omit seed instead of sending an invalid negative value: %#v", body)
				}
			}
		})
	}
	adaptive, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{
		Capability:  CapabilityVideo,
		Model:       "alibaba/wan-2.7/video-edit",
		Prompt:      "替换画面主体",
		Operation:   "inpaint",
		AspectRatio: "adaptive",
		Resolution:  "720p",
		Duration:    8,
		Images:      []MediaReference{{URL: "https://media.example/reference.png"}},
		Videos:      []MediaReference{{URL: "https://media.example/source.mp4"}},
	}})
	if err != nil {
		t.Fatal(err)
	}
	adaptiveBody := object(adaptive.Body)
	if adaptiveBody["aspectRatio"] != "16:9" {
		t.Fatalf("wan edit adaptive aspect ratio = %#v", adaptiveBody["aspectRatio"])
	}
}

func TestRunningHubVoiceCloneUsesDocumentedPayload(t *testing.T) {
	adapter, _ := Builtins().Get("runninghub-standard-audio")
	request := GenerationRequest{
		Capability: CapabilityAudio,
		Model:      "rhart-audio/text-to-audio/voice-clone",
		Prompt:     "这是声音预览。",
		Audios:     []MediaReference{{URL: "https://media.example/voice.wav"}},
		Extra:      map[string]any{"customVoiceId": "Voice1234"},
	}
	spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: request})
	if err != nil {
		t.Fatal(err)
	}
	body := object(spec.Body)
	if body["audio"] != "https://media.example/voice.wav" || body["custom_voice_id"] != "Voice1234" ||
		body["text"] != request.Prompt || body["model"] != "speech-02-hd" ||
		body["need_noise_reduction"] != false || body["need_volume_normalization"] != false {
		t.Fatalf("voice clone request = %#v", body)
	}
	if body["voice_id"] != nil {
		t.Fatalf("voice clone was treated as ordinary speech: %#v", body)
	}
	request.Extra = nil
	if _, err := adapter.BuildCreate(context.Background(), RequestContext{Request: request}); err == nil {
		t.Fatal("voice clone without a custom voice ID was accepted")
	}
}

func TestRunningHubSpeechSpeedUsesNumericValues(t *testing.T) {
	adapter, _ := Builtins().Get("runninghub-standard-audio")
	spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{
		Capability: CapabilityAudio,
		Model:      "rhart-audio/text-to-audio/speech-2.8-turbo",
		Prompt:     "test",
		Extra:      map[string]any{"audioVoice": "Wise_Woman", "audioSpeed": "1.25"},
	}})
	if err != nil {
		t.Fatal(err)
	}
	if speed, ok := object(spec.Body)["speed"].(float64); !ok || speed != 1.25 {
		t.Fatalf("speed = %#v", object(spec.Body)["speed"])
	}

	kling, _ := Builtins().Get("runninghub-standard-audio")
	klingSpec, err := kling.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{
		Capability: CapabilityAudio,
		Model:      "kling-lip-sync/tts",
		Prompt:     "test",
		Extra:      map[string]any{"audioVoice": "zhinen_xuesheng", "audioSpeed": "1.1"},
	}})
	if err != nil {
		t.Fatal(err)
	}
	if speed, ok := object(klingSpec.Body)["voiceSpeed"].(float64); !ok || speed != 1.1 {
		t.Fatalf("voiceSpeed = %#v", object(klingSpec.Body)["voiceSpeed"])
	}
}

func TestRunningHubMurekaSongRequiresLyricsBeforeSubmission(t *testing.T) {
	adapter, _ := Builtins().Get("runninghub-standard-audio")
	_, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{
		Capability: CapabilityAudio,
		Model:      "mureka-ai/mureka-v9/generate-song",
		Prompt:     "写一首轻快的歌",
	}})
	if err == nil || !strings.Contains(err.Error(), "歌词") {
		t.Fatalf("missing lyrics error = %v", err)
	}
	spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{
		Capability: CapabilityAudio,
		Model:      "mureka-ai/mureka-v9/generate-song",
		Prompt:     "轻快流行",
		Extra:      map[string]any{"audioLyrics": "第一句歌词\n第二句歌词"},
	}})
	if err != nil {
		t.Fatal(err)
	}
	if got := object(spec.Body)["lyrics"]; got != "第一句歌词\n第二句歌词" {
		t.Fatalf("lyrics = %#v", got)
	}
}

func TestRunningHubMagi2VideoModesUseDocumentedPayload(t *testing.T) {
	adapter, _ := Builtins().Get("runninghub-standard-video")
	textSpec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{
		Capability:    CapabilityVideo,
		Model:         "sand-ai/magi-2/text-to-video",
		Prompt:        "rain tunnel",
		AspectRatio:   "21:9",
		Resolution:    "1080p",
		Duration:      12,
		GenerateAudio: true,
		Extra:         map[string]any{"seed": 42},
		ProviderOptions: map[string]map[string]any{
			"runninghub-standard-video": {"watermark": true, "firstFrameUrl": "ignored"},
		},
	}})
	if err != nil {
		t.Fatal(err)
	}
	textBody := object(textSpec.Body)
	if textBody["prompt"] != "rain tunnel" || textBody["aspectRatio"] != "21:9" ||
		textBody["duration"] != "12" || textBody["resolution"] != "1080p" ||
		textBody["generateAudio"] != true || textBody["seed"] != 42 || textBody["watermark"] != nil || textBody["firstFrameUrl"] != nil {
		t.Fatalf("MAGI text payload = %#v", textBody)
	}
	mediaURL := func(name string) string { return "https:" + "//media.example/" + name }
	imageSpec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{
		Capability:  CapabilityVideo,
		Model:       "sand-ai/magi-2/image-to-video",
		AspectRatio: "16:9",
		Resolution:  "1080p",
		Duration:    5,
		Images: []MediaReference{
			{URL: mediaURL("first.png"), Role: "first_frame"},
			{URL: mediaURL("last.png"), Role: "last_frame"},
		},
	}})
	if err != nil {
		t.Fatal(err)
	}
	imageBody := object(imageSpec.Body)
	_, hasPrompt := imageBody["prompt"]
	if hasPrompt || imageBody["imageUrl"] != mediaURL("first.png") ||
		imageBody["endImageUrl"] != mediaURL("last.png") ||
		imageBody["firstFrameUrl"] != nil || imageBody["lastFrameUrl"] != nil || imageBody["watermark"] != nil {
		t.Fatalf("MAGI image payload = %#v", imageBody)
	}

	referenceSpec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{
		Capability:  CapabilityVideo,
		Model:       "sand-ai/magi-2/reference-to-video",
		Prompt:      "combine characters and sound",
		AspectRatio: "9:16",
		Resolution:  "1080p",
		Duration:    30,
		Images:      []MediaReference{{URL: mediaURL("character.png"), Role: "reference_image"}},
		Videos:      []MediaReference{{URL: mediaURL("motion.mp4")}},
		Audios:      []MediaReference{{URL: mediaURL("voice.mp3")}},
	}})
	if err != nil {
		t.Fatal(err)
	}
	referenceBody := object(referenceSpec.Body)
	if referenceBody["prompt"] != "combine characters and sound" ||
		!reflect.DeepEqual(referenceBody["imageUrls"], []string{mediaURL("character.png")}) ||
		!reflect.DeepEqual(referenceBody["videoUrls"], []string{mediaURL("motion.mp4")}) ||
		!reflect.DeepEqual(referenceBody["audioUrls"], []string{mediaURL("voice.mp3")}) ||
		referenceBody["watermark"] != nil {
		t.Fatalf("MAGI reference payload = %#v", referenceBody)
	}

	for _, request := range []GenerationRequest{
		{Capability: CapabilityVideo, Model: "sand-ai/magi-2/text-to-video", Resolution: "1080p", Duration: 5},
		{Capability: CapabilityVideo, Model: "sand-ai/magi-2/reference-to-video", Prompt: "missing media", Resolution: "1080p", Duration: 5},
	} {
		if _, err := adapter.BuildCreate(context.Background(), RequestContext{Request: request}); err == nil {
			t.Fatalf("MAGI accepted invalid request: %#v", request)
		}
	}
}

func TestRunningHubCreateSurfacesProviderErrorWithoutTaskID(t *testing.T) {
	adapter, _ := Builtins().Get("runninghub-standard-audio")
	created, err := adapter.ParseCreate(context.Background(), []byte(`{
		"errorCode":"40310",
		"errorMessage":"this model is no longer available on the selected endpoint",
		"taskId":""
	}`))
	if err != nil {
		t.Fatal(err)
	}
	if created.Status != StatusFailed || !strings.Contains(created.Message, "40310") || !strings.Contains(created.Message, "no longer available") {
		t.Fatalf("created = %#v", created)
	}
}
