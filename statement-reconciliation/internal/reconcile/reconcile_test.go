package reconcile

import (
	"fmt"
	"slices"
	"testing"

	"github.com/seichris/engineering-work-samples/statement-reconciliation/internal/money"
)

// amount parses a decimal amount of a known asset, for readable test tables.
func amount(code, decimal string) money.Amount {
	asset, err := money.LookupAsset(code)
	if err != nil {
		panic(err)
	}
	a, err := money.ParseDecimal(asset, decimal)
	if err != nil {
		panic(err)
	}
	return a
}

func record(line int, reference string, a money.Amount) Record {
	return Record{Line: line, Reference: reference, Amount: a}
}

// describe renders an outcome as "reference: status, statement lines [..], ledger lines [..]".
func describe(o Outcome) string {
	lines := func(records []Record) []int {
		out := []int{}
		for _, r := range records {
			out = append(out, r.Line)
		}
		return out
	}
	return fmt.Sprintf("%s: %s, statement lines %v, ledger lines %v", o.Reference, o.Status, lines(o.Statement), lines(o.Ledger))
}

func TestReconcile(t *testing.T) {
	tests := []struct {
		name      string
		statement []Record
		ledger    []Record
		want      []string
	}{
		{
			name:      "same asset and amount match",
			statement: []Record{record(2, "A-1", amount("USDC", "10.5"))},
			ledger:    []Record{record(2, "A-1", amount("USDC", "10.500000"))},
			want:      []string{"A-1: matched, statement lines [2], ledger lines [2]"},
		},
		{
			name:      "one smallest unit apart is a mismatch, beyond float64 precision",
			statement: []Record{record(2, "A-1", amount("ETH", "100000000.000000000000000001"))},
			ledger:    []Record{record(2, "A-1", amount("ETH", "100000000.000000000000000002"))},
			want:      []string{"A-1: amount mismatch, statement lines [2], ledger lines [2]"},
		},
		{
			name:      "opposite sign is an amount mismatch",
			statement: []Record{record(2, "A-1", amount("BTC", "0.25"))},
			ledger:    []Record{record(2, "A-1", amount("BTC", "-0.25"))},
			want:      []string{"A-1: amount mismatch, statement lines [2], ledger lines [2]"},
		},
		{
			// 1.00 EUR and 0.000100 USDC are both 100 smallest units.
			name:      "same unit count of a different asset is an asset mismatch",
			statement: []Record{record(2, "A-1", amount("EUR", "1.00"))},
			ledger:    []Record{record(2, "A-1", amount("USDC", "0.000100"))},
			want:      []string{"A-1: asset mismatch, statement lines [2], ledger lines [2]"},
		},
		{
			name:      "statement record without a ledger entry",
			statement: []Record{record(2, "A-1", amount("USDC", "10"))},
			want:      []string{"A-1: missing in ledger, statement lines [2], ledger lines []"},
		},
		{
			name:   "ledger entry without a statement record",
			ledger: []Record{record(2, "A-1", amount("USDC", "10"))},
			want:   []string{"A-1: missing in statement, statement lines [], ledger lines [2]"},
		},
		{
			name: "reference repeated in the statement is not matched, though one copy agrees",
			statement: []Record{
				record(2, "A-1", amount("USDC", "10")),
				record(3, "A-1", amount("USDC", "10")),
			},
			ledger: []Record{record(2, "A-1", amount("USDC", "10"))},
			want:   []string{"A-1: duplicate reference, statement lines [2 3], ledger lines [2]"},
		},
		{
			name:      "reference repeated in the ledger is not matched, though one copy agrees",
			statement: []Record{record(2, "A-1", amount("USDC", "10"))},
			ledger: []Record{
				record(2, "A-1", amount("USDC", "10")),
				record(5, "A-1", amount("USDC", "99")),
			},
			want: []string{"A-1: duplicate reference, statement lines [2], ledger lines [2 5]"},
		},
		{
			name: "reference repeated on one side and absent on the other is a duplicate, not missing",
			ledger: []Record{
				record(2, "A-1", amount("USDC", "10")),
				record(3, "A-1", amount("USDC", "10")),
			},
			want: []string{"A-1: duplicate reference, statement lines [], ledger lines [2 3]"},
		},
		{
			name: "reference repeated on both sides",
			statement: []Record{
				record(2, "A-1", amount("USDC", "10")),
				record(3, "A-1", amount("USDC", "10")),
			},
			ledger: []Record{
				record(2, "A-1", amount("USDC", "10")),
				record(3, "A-1", amount("USDC", "10")),
			},
			want: []string{"A-1: duplicate reference, statement lines [2 3], ledger lines [2 3]"},
		},
		{
			name: "a duplicate does not disturb other references",
			statement: []Record{
				record(2, "A-1", amount("USDC", "10")),
				record(3, "A-2", amount("BTC", "1")),
				record(4, "A-1", amount("USDC", "10")),
			},
			ledger: []Record{
				record(2, "A-1", amount("USDC", "10")),
				record(3, "A-2", amount("BTC", "1")),
			},
			want: []string{
				"A-1: duplicate reference, statement lines [2 4], ledger lines [2]",
				"A-2: matched, statement lines [3], ledger lines [3]",
			},
		},
		{
			name: "outcomes are ordered by reference, not by input order",
			statement: []Record{
				record(2, "C", amount("USDC", "3")),
				record(3, "A", amount("USDC", "1")),
			},
			ledger: []Record{
				record(2, "B", amount("USDC", "2")),
				record(3, "A", amount("USDC", "1")),
			},
			want: []string{
				"A: matched, statement lines [3], ledger lines [3]",
				"B: missing in statement, statement lines [], ledger lines [2]",
				"C: missing in ledger, statement lines [2], ledger lines []",
			},
		},
		{
			name:      "references are compared byte for byte",
			statement: []Record{record(2, "ref-1", amount("USDC", "1"))},
			ledger:    []Record{record(2, "REF-1", amount("USDC", "1"))},
			want: []string{
				"REF-1: missing in statement, statement lines [], ledger lines [2]",
				"ref-1: missing in ledger, statement lines [2], ledger lines []",
			},
		},
		{
			name: "no records",
			want: []string{},
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := []string{}
			for _, o := range Reconcile(tc.statement, tc.ledger) {
				got = append(got, describe(o))
			}
			if !slices.Equal(got, tc.want) {
				t.Errorf("Reconcile outcomes:\n got: %q\nwant: %q", got, tc.want)
			}
		})
	}
}

func TestReconciled(t *testing.T) {
	tests := []struct {
		name     string
		statuses []Status
		want     bool
	}{
		{name: "no outcomes", want: true},
		{name: "all matched", statuses: []Status{Matched, Matched}, want: true},
		{name: "duplicate reference", statuses: []Status{Matched, DuplicateReference}, want: false},
		{name: "amount mismatch", statuses: []Status{AmountMismatch, Matched}, want: false},
		{name: "asset mismatch", statuses: []Status{AssetMismatch}, want: false},
		{name: "missing in ledger", statuses: []Status{MissingInLedger}, want: false},
		{name: "missing in statement", statuses: []Status{MissingInStatement}, want: false},
		{name: "unclassified outcome", statuses: []Status{0}, want: false},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			var outcomes []Outcome
			for _, s := range tc.statuses {
				outcomes = append(outcomes, Outcome{Status: s})
			}
			if got := Reconciled(outcomes); got != tc.want {
				t.Errorf("Reconciled = %v, want %v", got, tc.want)
			}
		})
	}
}

func TestStatusZeroValueIsNotMatched(t *testing.T) {
	var s Status
	if s == Matched {
		t.Fatal("the zero Status must not be Matched")
	}
	if got, want := s.String(), "status(0)"; got != want {
		t.Errorf("String() = %q, want %q", got, want)
	}
}
