package app

import (
	"testing"
	"time"
)

func TestRecoveryScansAreOffsetAndSerialized(t *testing.T) {
	now := time.Date(2026, 11, 29, 12, 0, 0, 0, time.UTC)
	service := &Service{}
	scans := service.generationRecoveryScans(now)
	want := []struct {
		name  string
		after time.Duration
	}{
		{"assistant_continuation", 0},
		{"image", generationDeliveryRecoveryInterval / 4},
		{"video", generationDeliveryRecoveryInterval / 2},
		{"delivery", 3 * generationDeliveryRecoveryInterval / 4},
		{"smart_film", generationDeliveryRecoveryInterval - time.Second},
	}
	if len(scans) != len(want) {
		t.Fatalf("scan count = %d, want %d", len(scans), len(want))
	}
	seen := map[time.Time]bool{}
	for index, expected := range want {
		scan := scans[index]
		if scan.name != expected.name || !scan.next.Equal(now.Add(expected.after)) {
			t.Fatalf("scan %d = %s at %s, want %s at %s", index, scan.name, scan.next, expected.name, now.Add(expected.after))
		}
		if seen[scan.next] {
			t.Fatalf("scan %s shares a start slot at %s", scan.name, scan.next)
		}
		seen[scan.next] = true
	}
	next, wait := nextRecoveryScan(scans, now)
	if next == nil || next.name != "assistant_continuation" || wait != 0 {
		t.Fatalf("first scan = %#v wait=%s", next, wait)
	}
	next.next = now.Add(generationDeliveryRecoveryInterval)
	next, wait = nextRecoveryScan(scans, now)
	if next == nil || next.name != "image" || wait != generationDeliveryRecoveryInterval/4 {
		t.Fatalf("second scan = %#v wait=%s", next, wait)
	}
}
