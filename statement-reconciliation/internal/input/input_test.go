package input

import (
	"encoding/csv"
	"fmt"
	"io"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/seichris/engineering-work-samples/statement-reconciliation/internal/reconcile"
)

const (
	statementHeader = "reference,asset,amount,booked_at\n"
	ledgerHeader    = "provider_reference,asset,amount_minor,posted_at\n"
)

type reader func(name string, r io.Reader) ([]reconcile.Record, error)

func describe(r reconcile.Record) string {
	return fmt.Sprintf("line %d: %s is %s units of %s at %s",
		r.Line, r.Reference, r.Amount.Units(), r.Amount.Asset.Code, r.Time.UTC().Format(time.RFC3339))
}

func TestReadValid(t *testing.T) {
	tests := []struct {
		name string
		read reader
		csv  string
		want []string
	}{
		{
			name: "statement amounts are decimals in whole units",
			read: ReadStatement,
			csv: statementHeader +
				"A-1,BTC,0.5,2026-01-02T03:04:05Z\n" +
				"A-2,USDC,-10,2026-01-03T00:00:00Z\n",
			want: []string{
				"line 2: A-1 is 50000000 units of BTC at 2026-01-02T03:04:05Z",
				"line 3: A-2 is -10000000 units of USDC at 2026-01-03T00:00:00Z",
			},
		},
		{
			name: "ledger amounts are integers of the smallest unit",
			read: ReadLedger,
			csv: ledgerHeader +
				"A-1,BTC,50000000,2026-01-02T03:04:05Z\n" +
				"A-2,ETH,-12345678901234567890,2026-01-03T00:00:00Z\n",
			want: []string{
				"line 2: A-1 is 50000000 units of BTC at 2026-01-02T03:04:05Z",
				"line 3: A-2 is -12345678901234567890 units of ETH at 2026-01-03T00:00:00Z",
			},
		},
		{
			name: "timestamps with an offset are accepted",
			read: ReadStatement,
			csv:  statementHeader + "A-1,EUR,1.00,2026-01-02T03:04:05+02:00\n",
			want: []string{"line 2: A-1 is 100 units of EUR at 2026-01-02T01:04:05Z"},
		},
		{
			name: "every allowed reference character",
			read: ReadLedger,
			csv:  ledgerHeader + "Az09._:-,EUR,1,2026-01-02T03:04:05Z\n",
			want: []string{"line 2: Az09._:- is 1 units of EUR at 2026-01-02T03:04:05Z"},
		},
		{
			name: "line numbers count blank lines",
			read: ReadStatement,
			csv:  statementHeader + "A-1,EUR,1.00,2026-01-02T03:04:05Z\n\nA-2,EUR,2.00,2026-01-02T03:04:05Z\n",
			want: []string{
				"line 2: A-1 is 100 units of EUR at 2026-01-02T03:04:05Z",
				"line 4: A-2 is 200 units of EUR at 2026-01-02T03:04:05Z",
			},
		},
		{
			name: "header without records is a valid empty file",
			read: ReadStatement,
			csv:  statementHeader,
			want: []string{},
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			records, err := tc.read("f.csv", strings.NewReader(tc.csv))
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			got := []string{}
			for _, r := range records {
				got = append(got, describe(r))
			}
			if !slices.Equal(got, tc.want) {
				t.Errorf("records:\n got: %q\nwant: %q", got, tc.want)
			}
		})
	}
}

// The same value written in each file's own representation must compare equal.
func TestStatementDecimalEqualsLedgerUnits(t *testing.T) {
	statement, err := ReadStatement("s.csv", strings.NewReader(statementHeader+"A-1,ETH,12.34567890123456789,2026-01-02T03:04:05Z\n"))
	if err != nil {
		t.Fatal(err)
	}
	ledger, err := ReadLedger("l.csv", strings.NewReader(ledgerHeader+"A-1,ETH,12345678901234567890,2026-01-02T03:04:05Z\n"))
	if err != nil {
		t.Fatal(err)
	}
	if !statement[0].Amount.Equal(ledger[0].Amount) {
		t.Errorf("statement %s units and ledger %s units should be equal", statement[0].Amount.Units(), ledger[0].Amount.Units())
	}
}

func TestReadMalformed(t *testing.T) {
	const when = "2026-01-02T03:04:05Z"
	tests := []struct {
		name    string
		read    reader
		csv     string
		wantErr string
	}{
		{
			name:    "empty file",
			read:    ReadStatement,
			csv:     "",
			wantErr: `f.csv: file is empty; want header "reference,asset,amount,booked_at"`,
		},
		{
			name:    "ledger file given as the statement",
			read:    ReadStatement,
			csv:     ledgerHeader + "A-1,BTC,50000000," + when + "\n",
			wantErr: `f.csv:1: header is "provider_reference,asset,amount_minor,posted_at"; want "reference,asset,amount,booked_at"`,
		},
		{
			name:    "statement file given as the ledger",
			read:    ReadLedger,
			csv:     statementHeader + "A-1,BTC,0.5," + when + "\n",
			wantErr: `f.csv:1: header is "reference,asset,amount,booked_at"; want "provider_reference,asset,amount_minor,posted_at"`,
		},
		{
			name:    "header missing, first line is data",
			read:    ReadStatement,
			csv:     "A-1,BTC,0.5," + when + "\n",
			wantErr: `f.csv:1: header is "A-1,BTC,0.5,2026-01-02T03:04:05Z"; want "reference,asset,amount,booked_at"`,
		},
		{
			name:    "header with a byte order mark",
			read:    ReadStatement,
			csv:     "\ufeff" + statementHeader,
			wantErr: `f.csv:1: header is "\ufeffreference,asset,amount,booked_at"; want "reference,asset,amount,booked_at"`,
		},
		{
			name:    "too few fields",
			read:    ReadStatement,
			csv:     statementHeader + "A-1,BTC,0.5\n",
			wantErr: `f.csv:2: has 3 fields; want 4 (reference,asset,amount,booked_at)`,
		},
		{
			name:    "too many fields",
			read:    ReadLedger,
			csv:     ledgerHeader + "A-1,BTC,5," + when + ",extra\n",
			wantErr: `f.csv:2: has 5 fields; want 4 (provider_reference,asset,amount_minor,posted_at)`,
		},
		{
			name:    "error names the line it is on",
			read:    ReadStatement,
			csv:     statementHeader + "A-1,BTC,0.5," + when + "\nA-2,BTC,0.5," + when + "\nA-3,BTC,oops," + when + "\n",
			wantErr: `f.csv:4: column amount: "oops" is not a plain decimal number such as 12.50 or -0.001`,
		},
		{
			name:    "empty reference",
			read:    ReadStatement,
			csv:     statementHeader + ",BTC,0.5," + when + "\n",
			wantErr: `f.csv:2: column reference: "" must be 1-64 characters from A-Z a-z 0-9 . _ : -`,
		},
		{
			name:    "reference with surrounding space",
			read:    ReadLedger,
			csv:     ledgerHeader + " A-1,BTC,5," + when + "\n",
			wantErr: `f.csv:2: column provider_reference: " A-1" must be 1-64 characters from A-Z a-z 0-9 . _ : -`,
		},
		{
			name:    "reference with a terminal escape sequence is quoted, not echoed",
			read:    ReadStatement,
			csv:     statementHeader + "A\x1b[31m,BTC,0.5," + when + "\n",
			wantErr: `f.csv:2: column reference: "A\x1b[31m" must be 1-64 characters from A-Z a-z 0-9 . _ : -`,
		},
		{
			name:    "reference longer than 64 characters",
			read:    ReadStatement,
			csv:     statementHeader + strings.Repeat("A", 65) + ",BTC,0.5," + when + "\n",
			wantErr: `f.csv:2: column reference: "` + strings.Repeat("A", 65) + `" must be 1-64 characters from A-Z a-z 0-9 . _ : -`,
		},
		{
			name:    "unknown asset",
			read:    ReadStatement,
			csv:     statementHeader + "A-1,DOGE,0.5," + when + "\n",
			wantErr: `f.csv:2: column asset: unknown asset "DOGE" (known: BTC, ETH, EUR, USDC)`,
		},
		{
			name:    "asset codes are case sensitive",
			read:    ReadLedger,
			csv:     ledgerHeader + "A-1,btc,5," + when + "\n",
			wantErr: `f.csv:2: column asset: unknown asset "btc" (known: BTC, ETH, EUR, USDC)`,
		},
		{
			name:    "statement amount in exponent notation",
			read:    ReadStatement,
			csv:     statementHeader + "A-1,BTC,1e-3," + when + "\n",
			wantErr: `f.csv:2: column amount: "1e-3" is not a plain decimal number such as 12.50 or -0.001`,
		},
		{
			name:    "statement amount finer than the asset's smallest unit",
			read:    ReadStatement,
			csv:     statementHeader + "A-1,USDC,0.0000001," + when + "\n",
			wantErr: `f.csv:2: column amount: "0.0000001" has 7 decimal places but USDC has only 6; amounts are never rounded`,
		},
		{
			name:    "ledger amount written as a decimal",
			read:    ReadLedger,
			csv:     ledgerHeader + "A-1,BTC,0.5," + when + "\n",
			wantErr: `f.csv:2: column amount_minor: "0.5" is not a whole number of smallest units such as 1250 or -1250`,
		},
		{
			name:    "ledger amount empty",
			read:    ReadLedger,
			csv:     ledgerHeader + "A-1,BTC,," + when + "\n",
			wantErr: `f.csv:2: column amount_minor: "" is not a whole number of smallest units such as 1250 or -1250`,
		},
		{
			name:    "timestamp without a time",
			read:    ReadStatement,
			csv:     statementHeader + "A-1,BTC,0.5,2026-01-02\n",
			wantErr: `f.csv:2: column booked_at: "2026-01-02" is not an RFC 3339 timestamp such as 2026-01-31T09:30:00Z`,
		},
		{
			name:    "timestamp without a zone",
			read:    ReadLedger,
			csv:     ledgerHeader + "A-1,BTC,5,2026-01-02T03:04:05\n",
			wantErr: `f.csv:2: column posted_at: "2026-01-02T03:04:05" is not an RFC 3339 timestamp such as 2026-01-31T09:30:00Z`,
		},
		{
			name:    "timestamp that is not a real date",
			read:    ReadStatement,
			csv:     statementHeader + "A-1,BTC,0.5,2026-02-30T00:00:00Z\n",
			wantErr: `f.csv:2: column booked_at: "2026-02-30T00:00:00Z" is not an RFC 3339 timestamp such as 2026-01-31T09:30:00Z`,
		},
		{
			name:    "broken CSV quoting",
			read:    ReadStatement,
			csv:     statementHeader + "A-1,BTC,0.5," + when + "\nA\"2,BTC,0.5," + when + "\n",
			wantErr: "f.csv:3: malformed CSV: " + csv.ErrBareQuote.Error(),
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			records, err := tc.read("f.csv", strings.NewReader(tc.csv))
			if err == nil {
				t.Fatalf("no error; want %q", tc.wantErr)
			}
			if err.Error() != tc.wantErr {
				t.Errorf("error:\n got: %s\nwant: %s", err, tc.wantErr)
			}
			if records != nil {
				t.Errorf("returned %d records alongside the error; a malformed file must yield none", len(records))
			}
		})
	}
}

type failingReader struct{}

func (failingReader) Read([]byte) (int, error) { return 0, io.ErrUnexpectedEOF }

func TestReadReportsIOErrorWithFileName(t *testing.T) {
	_, err := ReadLedger("f.csv", failingReader{})
	if err == nil || err.Error() != "f.csv: unexpected EOF" {
		t.Errorf("error = %v, want %q", err, "f.csv: unexpected EOF")
	}
}
