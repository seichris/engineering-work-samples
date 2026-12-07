// Package input reads the two CSV files the reconciliation works on and turns
// every line into a validated reconcile.Record. One malformed line fails the
// whole file: nothing is reconciled from input that is only partly understood.
package input

import (
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"slices"
	"strings"
	"time"

	"github.com/seichris/engineering-work-samples/statement-reconciliation/internal/money"
	"github.com/seichris/engineering-work-samples/statement-reconciliation/internal/reconcile"
)

// Both files carry the same four facts in the same order. They differ in
// their column names and in how the amount is written.
var (
	statementColumns = []string{"reference", "asset", "amount", "booked_at"}
	ledgerColumns    = []string{"provider_reference", "asset", "amount_minor", "posted_at"}
)

const maxReferenceLen = 64

// ReadStatement parses a provider statement, whose amounts are decimal strings
// in whole units of the asset, for example "0.25" for BTC. name is only used
// to prefix errors.
func ReadStatement(name string, r io.Reader) ([]reconcile.Record, error) {
	return read(name, r, statementColumns, money.ParseDecimal)
}

// ReadLedger parses an internal ledger export, whose amounts are already
// integers of the asset's smallest unit, for example "25000000" for 0.25 BTC.
// name is only used to prefix errors.
func ReadLedger(name string, r io.Reader) ([]reconcile.Record, error) {
	return read(name, r, ledgerColumns, money.ParseUnits)
}

type amountParser func(money.Asset, string) (money.Amount, error)

func read(name string, r io.Reader, columns []string, parseAmount amountParser) ([]reconcile.Record, error) {
	cr := csv.NewReader(r)
	cr.FieldsPerRecord = -1 // counted in parseRecord, so the error can list the columns

	header, err := cr.Read()
	if err == io.EOF {
		return nil, fmt.Errorf("%s: file is empty; want header %q", name, strings.Join(columns, ","))
	}
	if err != nil {
		return nil, csvError(name, err)
	}
	if !slices.Equal(header, columns) {
		line, _ := cr.FieldPos(0)
		return nil, fmt.Errorf("%s:%d: header is %q; want %q",
			name, line, strings.Join(header, ","), strings.Join(columns, ","))
	}

	var records []reconcile.Record
	for {
		fields, err := cr.Read()
		if err == io.EOF {
			return records, nil
		}
		if err != nil {
			return nil, csvError(name, err)
		}
		line, _ := cr.FieldPos(0)
		record, err := parseRecord(fields, columns, parseAmount)
		if err != nil {
			return nil, fmt.Errorf("%s:%d: %w", name, line, err)
		}
		record.Line = line
		records = append(records, record)
	}
}

func parseRecord(fields, columns []string, parseAmount amountParser) (reconcile.Record, error) {
	if len(fields) != len(columns) {
		return reconcile.Record{}, fmt.Errorf("has %d fields; want %d (%s)",
			len(fields), len(columns), strings.Join(columns, ","))
	}
	fail := func(column int, err error) (reconcile.Record, error) {
		return reconcile.Record{}, fmt.Errorf("column %s: %w", columns[column], err)
	}

	reference := fields[0]
	if !validReference(reference) {
		return fail(0, fmt.Errorf("%q must be 1-%d characters from A-Z a-z 0-9 . _ : -", reference, maxReferenceLen))
	}
	asset, err := money.LookupAsset(fields[1])
	if err != nil {
		return fail(1, err)
	}
	amount, err := parseAmount(asset, fields[2])
	if err != nil {
		return fail(2, err)
	}
	when, err := time.Parse(time.RFC3339, fields[3])
	if err != nil {
		return fail(3, fmt.Errorf("%q is not an RFC 3339 timestamp such as 2026-01-31T09:30:00Z", fields[3]))
	}
	return reconcile.Record{Reference: reference, Amount: amount, Time: when}, nil
}

// validReference accepts a short, conservative character set. References are
// compared byte for byte and printed in the report, so spaces, control
// characters and look-alike Unicode are rejected up front.
func validReference(s string) bool {
	if s == "" || len(s) > maxReferenceLen {
		return false
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		switch {
		case 'A' <= c && c <= 'Z', 'a' <= c && c <= 'z', '0' <= c && c <= '9':
		case c == '.', c == '_', c == ':', c == '-':
		default:
			return false
		}
	}
	return true
}

func csvError(name string, err error) error {
	var parseErr *csv.ParseError
	if errors.As(err, &parseErr) {
		return fmt.Errorf("%s:%d: malformed CSV: %w", name, parseErr.Line, parseErr.Err)
	}
	return fmt.Errorf("%s: %w", name, err)
}
