// Command statement-reconciliation compares a provider statement with an
// internal ledger export and reports every reference on which they disagree.
//
// It is read-only: it opens the two input files for reading and writes a text
// report to standard output. It changes no file, balance or external system.
package main

import (
	"errors"
	"flag"
	"fmt"
	"io"
	"os"

	"github.com/seichris/engineering-work-samples/statement-reconciliation/internal/input"
	"github.com/seichris/engineering-work-samples/statement-reconciliation/internal/reconcile"
	"github.com/seichris/engineering-work-samples/statement-reconciliation/internal/report"
)

const program = "statement-reconciliation"

// Exit statuses, so a caller can tell "the books disagree" from "the tool
// could not do its job".
const (
	exitOK       = 0 // reconciled, or help was asked for
	exitFindings = 1 // at least one reference did not match
	exitError    = 2 // bad usage or unreadable or malformed input
)

func main() {
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr))
}

// run is the whole program apart from the process exit, so tests can call it
// with their own arguments and writers.
func run(args []string, stdout, stderr io.Writer) int {
	flags := flag.NewFlagSet(program, flag.ContinueOnError)
	flags.SetOutput(stderr)
	statementPath := flags.String("statement", "", "provider statement CSV `file`")
	ledgerPath := flags.String("ledger", "", "internal ledger CSV `file`")
	flags.Usage = func() {
		fmt.Fprintf(stderr, "Usage: %s -statement FILE -ledger FILE\n\n", program)
		fmt.Fprintln(stderr, "Compares a provider statement with an internal ledger export and prints")
		fmt.Fprintln(stderr, "every reference on which they disagree. Reads the two files; writes only")
		fmt.Fprintln(stderr, "the report.")
		fmt.Fprintln(stderr)
		flags.PrintDefaults()
		fmt.Fprintln(stderr, "\nExit status: 0 reconciled, 1 findings, 2 usage or input error.")
	}
	if err := flags.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return exitOK
		}
		return exitError // the flag package has already explained why
	}
	if flags.NArg() > 0 {
		return fail(stderr, fmt.Errorf("unexpected argument %q; run with -h for usage", flags.Arg(0)))
	}
	if *statementPath == "" || *ledgerPath == "" {
		return fail(stderr, errors.New("-statement and -ledger are both required; run with -h for usage"))
	}

	statement, err := readFile(*statementPath, input.ReadStatement)
	if err != nil {
		return fail(stderr, err)
	}
	ledger, err := readFile(*ledgerPath, input.ReadLedger)
	if err != nil {
		return fail(stderr, err)
	}

	outcomes := reconcile.Reconcile(statement, ledger)
	if err := report.Write(stdout, statement, ledger, outcomes); err != nil {
		return fail(stderr, fmt.Errorf("writing report: %w", err))
	}
	if !reconcile.Reconciled(outcomes) {
		return exitFindings
	}
	return exitOK
}

func readFile(path string, parse func(name string, r io.Reader) ([]reconcile.Record, error)) ([]reconcile.Record, error) {
	f, err := os.Open(path) // read-only
	if err != nil {
		return nil, err
	}
	defer f.Close()
	return parse(path, f)
}

func fail(stderr io.Writer, err error) int {
	fmt.Fprintf(stderr, "%s: %v\n", program, err)
	return exitError
}
