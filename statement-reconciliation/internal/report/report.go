// Package report renders reconciliation outcomes as plain text. The text is a
// function of its arguments only: no clock, locale, map order or file path
// reaches the output, so the same inputs always produce the same bytes.
package report

import (
	"bytes"
	"fmt"
	"io"
	"slices"
	"strings"
	"time"

	"github.com/seichris/engineering-work-samples/statement-reconciliation/internal/money"
	"github.com/seichris/engineering-work-samples/statement-reconciliation/internal/reconcile"
)

// findingSections fixes the order in which findings are counted and listed.
var findingSections = []struct {
	status reconcile.Status
	title  string
}{
	{reconcile.DuplicateReference, "Duplicate reference: used more than once on one side, so none of its records were matched"},
	{reconcile.AmountMismatch, "Amount mismatch: same reference and asset, different amount"},
	{reconcile.AssetMismatch, "Asset mismatch: same reference, different asset, so amounts are not compared"},
	{reconcile.MissingInLedger, "Missing in ledger: in the provider statement only"},
	{reconcile.MissingInStatement, "Missing in statement: in the internal ledger only"},
}

const countLine = "  %-21s %d\n"

// Write renders the report for outcomes, which must come from
// reconcile.Reconcile(statement, ledger).
func Write(w io.Writer, statement, ledger []reconcile.Record, outcomes []reconcile.Outcome) error {
	var b bytes.Buffer

	b.WriteString("Statement reconciliation\n")

	b.WriteString("\nRecords read\n")
	fmt.Fprintf(&b, countLine, "provider statement", len(statement))
	fmt.Fprintf(&b, countLine, "internal ledger", len(ledger))

	writeDenominations(&b, statement, ledger)

	counts := make(map[reconcile.Status]int)
	for _, o := range outcomes {
		counts[o.Status]++
	}
	b.WriteString("\nReferences\n")
	fmt.Fprintf(&b, countLine, reconcile.Matched, counts[reconcile.Matched])
	for _, section := range findingSections {
		fmt.Fprintf(&b, countLine, section.status, counts[section.status])
	}

	for _, section := range findingSections {
		if counts[section.status] == 0 {
			continue
		}
		fmt.Fprintf(&b, "\n%s\n", section.title)
		for _, o := range outcomes {
			if o.Status != section.status {
				continue
			}
			if err := writeOutcome(&b, o); err != nil {
				return err
			}
		}
	}

	verdict := "RECONCILED"
	if !reconcile.Reconciled(outcomes) {
		verdict = "NOT RECONCILED"
	}
	fmt.Fprintf(&b, "\nResult: %s (%d of %d references matched)\n", verdict, counts[reconcile.Matched], len(outcomes))

	_, err := w.Write(b.Bytes())
	return err
}

// writeDenominations states the smallest unit of every asset in the inputs, so
// each "units" figure in the report can be read without outside knowledge.
func writeDenominations(b *bytes.Buffer, statement, ledger []reconcile.Record) {
	seen := make(map[money.Asset]bool)
	var assets []money.Asset
	for _, records := range [][]reconcile.Record{statement, ledger} {
		for _, r := range records {
			if asset := r.Amount.Asset; !seen[asset] {
				seen[asset] = true
				assets = append(assets, asset)
			}
		}
	}
	if len(assets) == 0 {
		return
	}
	slices.SortFunc(assets, func(x, y money.Asset) int { return strings.Compare(x.Code, y.Code) })

	b.WriteString("\nDenominations (amounts are compared as integers of each asset's smallest unit)\n")
	for _, asset := range assets {
		fmt.Fprintf(b, "  %-5s %d decimals, 1 unit = %s\n", asset.Code, asset.Decimals, money.NewAmount(asset, 1))
	}
}

func writeOutcome(b *bytes.Buffer, o reconcile.Outcome) error {
	fmt.Fprintf(b, "  %s\n", o.Reference)
	for _, r := range o.Statement {
		writeRecord(b, "statement", r)
	}
	for _, r := range o.Ledger {
		writeRecord(b, "ledger", r)
	}
	if o.Status == reconcile.AmountMismatch {
		difference, err := o.Ledger[0].Amount.Sub(o.Statement[0].Amount)
		if err != nil {
			return fmt.Errorf("reference %s: %w", o.Reference, err)
		}
		fmt.Fprintf(b, "    ledger minus statement: %s (%s units)\n", difference, difference.Units())
	}
	return nil
}

func writeRecord(b *bytes.Buffer, side string, r reconcile.Record) {
	fmt.Fprintf(b, "    %-9s line %d: %s (%s units), %s\n",
		side, r.Line, r.Amount, r.Amount.Units(), r.Time.UTC().Format(time.RFC3339))
}
