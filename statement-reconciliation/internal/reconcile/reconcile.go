// Package reconcile pairs provider statement records with internal ledger
// records by reference and gives every reference exactly one status.
package reconcile

import (
	"fmt"
	"slices"
	"time"

	"github.com/seichris/engineering-work-samples/statement-reconciliation/internal/money"
)

// Record is one validated line of either input file.
type Record struct {
	Line      int          // 1-based line number in the source file
	Reference string       // the matching key
	Amount    money.Amount // exact, in the asset's smallest unit
	Time      time.Time    // booking or posting time; context only, never compared
}

// Status is the result of reconciling one reference. The zero value is not a
// valid status, so an Outcome that was never classified cannot read as matched.
type Status int

const (
	// Matched: one record on each side, same asset, same amount.
	Matched Status = iota + 1
	// DuplicateReference: the reference occurs more than once on a side.
	DuplicateReference
	// AmountMismatch: one record on each side, same asset, different amount.
	AmountMismatch
	// AssetMismatch: one record on each side, different assets.
	AssetMismatch
	// MissingInLedger: in the provider statement only.
	MissingInLedger
	// MissingInStatement: in the internal ledger only.
	MissingInStatement
)

func (s Status) String() string {
	switch s {
	case Matched:
		return "matched"
	case DuplicateReference:
		return "duplicate reference"
	case AmountMismatch:
		return "amount mismatch"
	case AssetMismatch:
		return "asset mismatch"
	case MissingInLedger:
		return "missing in ledger"
	case MissingInStatement:
		return "missing in statement"
	}
	return fmt.Sprintf("status(%d)", int(s))
}

// Outcome is everything known about one reference: its status and every
// record that carries it, in file order.
//
// Matched, AmountMismatch and AssetMismatch outcomes have exactly one record
// on each side. A missing outcome has one record on one side and none on the
// other. A DuplicateReference outcome has two or more records on at least one
// side.
type Outcome struct {
	Reference string
	Status    Status
	Statement []Record
	Ledger    []Record
}

// Reconcile returns one Outcome for every reference found in either input,
// ordered by reference (byte order). The result does not depend on the order
// of the input records.
func Reconcile(statement, ledger []Record) []Outcome {
	statementByRef := groupByReference(statement)
	ledgerByRef := groupByReference(ledger)

	references := sortedReferences(statementByRef, ledgerByRef)
	outcomes := make([]Outcome, 0, len(references))
	for _, ref := range references {
		o := Outcome{Reference: ref, Statement: statementByRef[ref], Ledger: ledgerByRef[ref]}
		// Duplicates are settled before anything is matched. When a reference
		// is repeated there is no way to know which record is the true
		// counterpart, so none of them is paired, even if one copy agrees.
		if len(o.Statement) > 1 || len(o.Ledger) > 1 {
			o.Status = DuplicateReference
		} else {
			o.Status = match(o.Statement, o.Ledger)
		}
		outcomes = append(outcomes, o)
	}
	return outcomes
}

// match classifies a reference that occurs at most once on each side and at
// least once overall.
func match(statement, ledger []Record) Status {
	switch {
	case len(ledger) == 0:
		return MissingInLedger
	case len(statement) == 0:
		return MissingInStatement
	case statement[0].Amount.Asset != ledger[0].Amount.Asset:
		return AssetMismatch
	case !statement[0].Amount.Equal(ledger[0].Amount):
		return AmountMismatch
	}
	return Matched
}

// Reconciled reports whether every reference matched.
func Reconciled(outcomes []Outcome) bool {
	for _, o := range outcomes {
		if o.Status != Matched {
			return false
		}
	}
	return true
}

func groupByReference(records []Record) map[string][]Record {
	groups := make(map[string][]Record)
	for _, r := range records {
		groups[r.Reference] = append(groups[r.Reference], r)
	}
	return groups
}

func sortedReferences(a, b map[string][]Record) []string {
	references := make([]string, 0, len(a)+len(b))
	for ref := range a {
		references = append(references, ref)
	}
	for ref := range b {
		if _, seen := a[ref]; !seen {
			references = append(references, ref)
		}
	}
	slices.Sort(references)
	return references
}
