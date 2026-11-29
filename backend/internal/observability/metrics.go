package observability

import (
	"math"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	modelBudgetWindow       = 50
	modelBudgetMinSamples   = 10
	defaultMagi2ErrorBudget = 0.15
)

// Default is the process-wide operational registry. The server exposes its
// bounded snapshot through health so recovery and cache behavior can be
// monitored without logging user or provider payloads.
var Default = New()

type Registry struct {
	mu           sync.Mutex
	counters     map[string]uint64
	scans        map[string]*scanState
	modelBudgets map[string]*modelState
}

type modelOutcome struct {
	success  bool
	upstream bool
	category string
}

type modelState struct {
	outcomes []modelOutcome
}

type scanState struct {
	count      uint64
	failures   uint64
	totalNanos int64
	lastNanos  int64
	maxNanos   int64
}

type Snapshot struct {
	Counters     map[string]uint64      `json:"counters"`
	Rates        map[string]Rate        `json:"rates"`
	Scans        map[string]ScanStats   `json:"scans"`
	ModelBudgets map[string]ModelBudget `json:"modelBudgets"`
}

type Rate struct {
	Hits  uint64  `json:"hits"`
	Total uint64  `json:"total"`
	Ratio float64 `json:"ratio"`
}

type ScanStats struct {
	Count     uint64  `json:"count"`
	Failures  uint64  `json:"failures"`
	TotalMs   float64 `json:"totalMs"`
	AverageMs float64 `json:"averageMs"`
	LastMs    float64 `json:"lastMs"`
	MaxMs     float64 `json:"maxMs"`
}

type ModelBudget struct {
	Window          int               `json:"window"`
	Samples         int               `json:"samples"`
	UpstreamErrors  int               `json:"upstreamErrors"`
	FailureRate     float64           `json:"failureRate"`
	MaxFailureRate  float64           `json:"maxFailureRate"`
	State           string            `json:"state"`
	Enforcement     string            `json:"enforcement"`
	ErrorCategories map[string]uint64 `json:"errorCategories,omitempty"`
}

func New() *Registry {
	return &Registry{
		counters:     make(map[string]uint64),
		scans:        make(map[string]*scanState),
		modelBudgets: make(map[string]*modelState),
	}
}

func Inc(name string) { Default.Add(name, 1) }

func ObserveScan(name string, duration time.Duration, err error) {
	Default.ObserveScan(name, duration, err)
}

func (r *Registry) Add(name string, delta uint64) {
	if r == nil || strings.TrimSpace(name) == "" || delta == 0 {
		return
	}
	r.mu.Lock()
	r.counters[name] += delta
	r.mu.Unlock()
}

func (r *Registry) ObserveScan(name string, duration time.Duration, err error) {
	if r == nil || strings.TrimSpace(name) == "" {
		return
	}
	if duration < 0 {
		duration = 0
	}
	r.mu.Lock()
	state := r.scans[name]
	if state == nil {
		state = &scanState{}
		r.scans[name] = state
	}
	nanos := duration.Nanoseconds()
	state.count++
	if err != nil {
		state.failures++
	}
	state.totalNanos += nanos
	state.lastNanos = nanos
	if nanos > state.maxNanos {
		state.maxNanos = nanos
	}
	r.mu.Unlock()
}

func (r *Registry) RecordModelOutcome(model string, success bool, upstreamFailure bool, category string) {
	if r == nil || !isBudgetedModel(model) {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	key := "magi-2"
	state := r.modelBudgets[key]
	if state == nil {
		state = &modelState{}
		r.modelBudgets[key] = state
	}
	state.outcomes = append(state.outcomes, modelOutcome{
		success: success, upstream: upstreamFailure, category: strings.TrimSpace(category),
	})
	if len(state.outcomes) > modelBudgetWindow {
		copy(state.outcomes, state.outcomes[len(state.outcomes)-modelBudgetWindow:])
		state.outcomes = state.outcomes[:modelBudgetWindow]
	}
}

func (r *Registry) Snapshot() Snapshot {
	if r == nil {
		return Snapshot{
			Counters: map[string]uint64{}, Rates: map[string]Rate{}, Scans: map[string]ScanStats{}, ModelBudgets: map[string]ModelBudget{},
		}
	}
	r.mu.Lock()
	defer r.mu.Unlock()

	counters := make(map[string]uint64, len(r.counters))
	for name, value := range r.counters {
		counters[name] = value
	}
	scans := make(map[string]ScanStats, len(r.scans))
	for name, state := range r.scans {
		totalMs := nanosToMillis(state.totalNanos)
		averageMs := 0.0
		if state.count > 0 {
			averageMs = round4(totalMs / float64(state.count))
		}
		scans[name] = ScanStats{
			Count: state.count, Failures: state.failures, TotalMs: totalMs,
			AverageMs: averageMs, LastMs: nanosToMillis(state.lastNanos), MaxMs: nanosToMillis(state.maxNanos),
		}
	}
	budgets := make(map[string]ModelBudget, len(r.modelBudgets))
	for model, state := range r.modelBudgets {
		budgets[model] = buildModelBudget(state)
	}
	return Snapshot{
		Counters: counters,
		Rates: map[string]Rate{
			"reference_upload_dedupe": rate(
				counters["reference_upload.cache_hits"]+counters["reference_upload.flight_joins"],
				counters["reference_upload.requests"],
			),
			"balance_cache": rate(
				counters["balance_cache.fresh_hits"]+counters["balance_cache.flight_joins"],
				counters["balance_cache.requests"],
			),
		},
		Scans: scans, ModelBudgets: budgets,
	}
}

func buildModelBudget(state *modelState) ModelBudget {
	outcomes := []modelOutcome(nil)
	if state != nil {
		outcomes = state.outcomes
	}
	failures := 0
	categories := make(map[string]uint64)
	for _, outcome := range outcomes {
		if outcome.upstream {
			failures++
			category := outcome.category
			if category == "" {
				category = "unknown"
			}
			categories[category]++
		}
	}
	samples := len(outcomes)
	failureRate := 0.0
	if samples > 0 {
		failureRate = round4(float64(failures) / float64(samples))
	}
	maxRate := magi2ErrorBudget()
	budgetState := "collecting"
	if samples >= modelBudgetMinSamples {
		switch {
		case failureRate <= maxRate*0.7:
			budgetState = "healthy"
		case failureRate <= maxRate:
			budgetState = "at_risk"
		default:
			budgetState = "exhausted"
		}
	}
	if len(categories) == 0 {
		categories = nil
	}
	return ModelBudget{
		Window: modelBudgetWindow, Samples: samples, UpstreamErrors: failures,
		FailureRate: failureRate, MaxFailureRate: maxRate, State: budgetState,
		Enforcement: "monitor_only", ErrorCategories: categories,
	}
}

func isBudgetedModel(model string) bool {
	model = strings.ToLower(strings.TrimSpace(model))
	return strings.Contains(model, "magi-2") || strings.Contains(model, "magi2")
}

func magi2ErrorBudget() float64 {
	raw := strings.TrimSpace(os.Getenv("CANVAS_MAGI2_ERROR_BUDGET"))
	if raw == "" {
		return defaultMagi2ErrorBudget
	}
	value, err := strconv.ParseFloat(raw, 64)
	if err != nil || value <= 0 || value >= 1 {
		return defaultMagi2ErrorBudget
	}
	return round4(value)
}

func rate(hits, total uint64) Rate {
	ratio := 0.0
	if total > 0 {
		ratio = round4(float64(hits) / float64(total))
	}
	return Rate{Hits: hits, Total: total, Ratio: ratio}
}

func nanosToMillis(value int64) float64 {
	if value <= 0 {
		return 0
	}
	return round4(float64(value) / float64(time.Millisecond))
}

func round4(value float64) float64 {
	return math.Round(value*10000) / 10000
}
