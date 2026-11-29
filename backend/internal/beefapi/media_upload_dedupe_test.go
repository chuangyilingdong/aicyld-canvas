package beefapi

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestUploadReferenceCoalescesConcurrentBatchWrites(t *testing.T) {
	t.Setenv("CANVAS_ALLOW_PRIVATE_UPSTREAMS", "true")
	data := []byte{0x89, 'P', 'N', 'G', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0}
	sum := sha256.Sum256(data)
	hash := hex.EncodeToString(sum[:])
	var uploads, puts atomic.Int32
	var server *httptest.Server
	server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1/media/uploads":
			uploads.Add(1)
			time.Sleep(30 * time.Millisecond)
			_ = json.NewEncoder(w).Encode(UploadSession{Ticket: "shared", UploadURL: server.URL + "/put", UploadMethod: "PUT"})
		case "/put":
			puts.Add(1)
			_, _ = io.Copy(io.Discard, r.Body)
		case "/v1/media/uploads/complete":
			_ = json.NewEncoder(w).Encode(UploadedMedia{Kind: "image", URL: server.URL + "/final.png", Mime: "image/png", Bytes: int64(len(data)), SHA256: hash})
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()

	client := &MediaClient{BaseURL: server.URL, APIKey: "same-account", AllowHTTPTest: true, Open: func(context.Context, string) (io.ReadCloser, string, int64, error) {
		return io.NopCloser(bytes.NewReader(data)), "image/png", int64(len(data)), nil
	}}
	ref := LocalMediaReference{MediaReference: MediaReference{Kind: "image", Role: "reference"}, StorageKey: "resource:shared"}
	var wg sync.WaitGroup
	urls := make(chan string, 5)
	errors := make(chan error, 5)
	for index := 0; index < 5; index++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			url, err := client.UploadReference(context.Background(), ref)
			urls <- url
			errors <- err
		}()
	}
	wg.Wait()
	close(urls)
	close(errors)
	for err := range errors {
		if err != nil {
			t.Fatal(err)
		}
	}
	for url := range urls {
		if url != server.URL+"/final.png" {
			t.Fatalf("upload URL = %q", url)
		}
	}
	if uploads.Load() != 1 || puts.Load() != 1 {
		t.Fatalf("uploads=%d puts=%d, want one shared upload", uploads.Load(), puts.Load())
	}
}
