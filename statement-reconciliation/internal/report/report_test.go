package report

import (
	"bytes"
	"errors"
	"testing"
	"time"

	"github.com/seichris/engineering-work-samples/statement-reconciliation/internal/money"
	"github.com/seichris/engineering-work-samples/statement-reconciliation/internal/reconcile"
)

// Full reports for realistic inputs are pinned by the golden files that
// main_test.go compares against. These tests cover what those files do not.

func TestWriteWithoutRecords(t *testing.T) {
	const want = `Statement reconciliation

Records read
  provider statement    0
  internal ledger       0

References
  matched               0
  duplicate reference   0
  amount mismatch       0
  asset mismatch        0
  missing in ledger     0
  missing in statement  0

Result: RECONCILED (0 of 0 references matched)
`
	var got bytes.Buffer
	if err := Write(&got, nil, nil, nil); err != nil {
		t.Fatal(err)
	}
	if got.String() != want {
		t.Errorf("report:\n--- got ---\n%s--- want ---\n%s", got.String(), want)
	}
}

// Records are listed in file order, statement before ledger, and outcomes in
// the order given, so the text never depends on map iteration.
func TestWriteIsStableAcrossRuns(t *testing.T) {
	usdc, err := money.LookupAsset("USDC")
	if err != nil {
		t.Fatal(err)
	}
	when := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	var statement, ledger []reconcile.Record
	for i, ref := range []string{"D", "B", "A", "C"} {
		statement = append(statement, reconcile.Record{Line: i + 2, Reference: ref, Amount: money.NewAmount(usdc, int64(i)), Time: when})
		ledger = append(ledger, reconcile.Record{Line: i + 2, Reference: ref, Amount: money.NewAmount(usdc, int64(i+1)), Time: when})
	}
	outcomes := reconcile.Reconcile(statement, ledger)

	var first bytes.Buffer
	if err := Write(&first, statement, ledger, outcomes); err != nil {
		t.Fatal(err)
	}
	for run := 0; run < 20; run++ {
		var again bytes.Buffer
		if err := Write(&again, statement, ledger, reconcile.Reconcile(statement, ledger)); err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal(first.Bytes(), again.Bytes()) {
			t.Fatalf("run %d produced a different report:\n--- first ---\n%s--- now ---\n%s", run, first.String(), again.String())
		}
	}
}

type failingWriter struct{ err error }

func (w failingWriter) Write([]byte) (int, error) { return 0, w.err }

func TestWriteReturnsWriterError(t *testing.T) {
	want := errors.New("disk full")
	if err := Write(failingWriter{want}, nil, nil, nil); !errors.Is(err, want) {
		t.Errorf("error = %v, want %v", err, want)
	}
}
