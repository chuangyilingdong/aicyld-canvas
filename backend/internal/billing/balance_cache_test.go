package billing

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"
)

func TestBalanceUsesFreshCacheAndStaleFallbackWhenLedgerFails(t *testing.T) {
	var requests atomic.Int32
	var fail atomic.Bool
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests.Add(1)
		if r.URL.Path != "/api/internal/canvas-billing/balance" {
			http.NotFound(w, r)
			return
		}
		if fail.Load() {
			http.Error(w, `{"error":"database is locked","code":"DB_BUSY"}`, http.StatusInternalServerError)
			return
		}
		_ = json.NewEncoder(w).Encode(BillingBalance{Enabled: true, Balance: 42})
	}))
	defer server.Close()
	client := &Client{baseURL: server.URL, secret: "fixture", http: server.Client()}
	ctx := context.Background()
	first, err := client.Balance(ctx, "sso_user")
	if err != nil || first.Balance != 42 || first.Stale {
		t.Fatalf("first balance = %#v err=%v", first, err)
	}
	cached, err := client.Balance(ctx, "sso_user")
	if err != nil || cached.Balance != 42 || requests.Load() != 1 {
		t.Fatalf("fresh cache = %#v err=%v requests=%d", cached, err, requests.Load())
	}

	client.balanceMu.Lock()
	entry := client.balanceCache["user"]
	entry.fetchedAt = time.Now().Add(-billingBalanceFreshTTL - time.Second)
	client.balanceCache["user"] = entry
	client.balanceMu.Unlock()
	fail.Store(true)
	stale, err := client.Balance(ctx, "sso_user")
	if err != nil || stale.Balance != 42 || !stale.Stale {
		t.Fatalf("stale fallback = %#v err=%v", stale, err)
	}
	if requests.Load() != 2 {
		t.Fatalf("requests = %d", requests.Load())
	}
}
