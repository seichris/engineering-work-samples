package main

import (
	"bytes"
	"errors"
	"os"
	"os/exec"
	"strings"
	"testing"
)

// runMainEnv makes the test binary behave as the real command. TestMain checks
// it, so a test can start the binary again and observe main() itself: the real
// argument handling, standard streams and process exit status.
const runMainEnv = "STATEMENT_RECONCILIATION_RUN_MAIN"

func TestMain(m *testing.M) {
	if os.Getenv(runMainEnv) == "1" {
		main() // exits the process
	}
	os.Exit(m.Run())
}

type result struct {
	exit   int
	stdout string
	stderr string
}

// Every command-line case runs twice: through run in this process, and
// through main in a child process.
var entryPoints = []struct {
	name   string
	invoke func(t *testing.T, args []string) result
}{
	{"run", invokeRun},
	{"main", invokeMain},
}

func invokeRun(_ *testing.T, args []string) result {
	var stdout, stderr bytes.Buffer
	exit := run(args, &stdout, &stderr)
	return result{exit, stdout.String(), stderr.String()}
}

func invokeMain(t *testing.T, args []string) result {
	t.Helper()
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command(exe, args...)
	cmd.Env = append(os.Environ(), runMainEnv+"=1")
	var stdout, stderr bytes.Buffer
	cmd.Stdout, cmd.Stderr = &stdout, &stderr
	var exitErr *exec.ExitError
	if err := cmd.Run(); err != nil && !errors.As(err, &exitErr) {
		t.Fatalf("running %s: %v", exe, err)
	}
	return result{cmd.ProcessState.ExitCode(), stdout.String(), stderr.String()}
}

// fixture returns the arguments for the pair of input files in dir.
func fixture(dir string) []string {
	return []string{"-statement", dir + "/provider_statement.csv", "-ledger", dir + "/internal_ledger.csv"}
}

// exampleArgs is the command line shown in the README.
var exampleArgs = fixture("example")

func TestCommandLine(t *testing.T) {
	tests := []struct {
		name       string
		args       []string
		wantExit   int
		wantStdout string // file holding the expected report; empty means no output
		wantStderr string
	}{
		{
			name:       "example with one finding of every kind",
			args:       exampleArgs,
			wantExit:   exitFindings,
			wantStdout: "example/expected_output.txt",
		},
		{
			name:       "fully reconciled files in different row order",
			args:       fixture("testdata/reconciled"),
			wantExit:   exitOK,
			wantStdout: "testdata/reconciled/expected_output.txt",
		},
		{
			name:     "statement amount finer than the asset's smallest unit",
			args:     fixture("testdata/statement_excess_precision"),
			wantExit: exitError,
			wantStderr: `statement-reconciliation: testdata/statement_excess_precision/provider_statement.csv:3: ` +
				`column amount: "0.123456789" has 9 decimal places but BTC has only 8; amounts are never rounded` + "\n",
		},
		{
			name:     "ledger asset without a known denomination",
			args:     fixture("testdata/ledger_unknown_asset"),
			wantExit: exitError,
			wantStderr: `statement-reconciliation: testdata/ledger_unknown_asset/internal_ledger.csv:3: ` +
				`column asset: unknown asset "DOGE" (known: BTC, ETH, EUR, USDC)` + "\n",
		},
		{
			name:     "the two files swapped",
			args:     []string{"-statement", "example/internal_ledger.csv", "-ledger", "example/provider_statement.csv"},
			wantExit: exitError,
			wantStderr: `statement-reconciliation: example/internal_ledger.csv:1: ` +
				`header is "provider_reference,asset,amount_minor,posted_at"; want "reference,asset,amount,booked_at"` + "\n",
		},
		{
			name:       "ledger flag missing",
			args:       []string{"-statement", "example/provider_statement.csv"},
			wantExit:   exitError,
			wantStderr: "statement-reconciliation: -statement and -ledger are both required; run with -h for usage\n",
		},
		{
			name:       "no arguments",
			args:       nil,
			wantExit:   exitError,
			wantStderr: "statement-reconciliation: -statement and -ledger are both required; run with -h for usage\n",
		},
		{
			name:       "stray positional argument",
			args:       append(fixture("example"), "extra.csv"),
			wantExit:   exitError,
			wantStderr: `statement-reconciliation: unexpected argument "extra.csv"; run with -h for usage` + "\n",
		},
	}
	for _, tc := range tests {
		for _, entry := range entryPoints {
			t.Run(tc.name+"/"+entry.name, func(t *testing.T) {
				got := entry.invoke(t, tc.args)

				if got.exit != tc.wantExit {
					t.Errorf("exit status = %d, want %d", got.exit, tc.wantExit)
				}
				wantStdout := ""
				if tc.wantStdout != "" {
					wantStdout = mustReadFile(t, tc.wantStdout)
				}
				if got.stdout != wantStdout {
					t.Errorf("stdout:\n--- got ---\n%s--- want ---\n%s", got.stdout, wantStdout)
				}
				if got.stderr != tc.wantStderr {
					t.Errorf("stderr:\n--- got ---\n%s--- want ---\n%s", got.stderr, tc.wantStderr)
				}
			})
		}
	}
}

// These cases print text owned by the operating system or the flag package,
// so they check the exit status and the part of the message that is ours.
func TestCommandLineMessagesFromOutside(t *testing.T) {
	tests := []struct {
		name             string
		args             []string
		wantExit         int
		wantStderrPrefix string
	}{
		{
			name:             "statement file does not exist",
			args:             []string{"-statement", "testdata/no_such_file.csv", "-ledger", "example/internal_ledger.csv"},
			wantExit:         exitError,
			wantStderrPrefix: "statement-reconciliation: open testdata/no_such_file.csv: ",
		},
		{
			name:             "ledger file does not exist",
			args:             []string{"-statement", "example/provider_statement.csv", "-ledger", "testdata/no_such_file.csv"},
			wantExit:         exitError,
			wantStderrPrefix: "statement-reconciliation: open testdata/no_such_file.csv: ",
		},
		{
			name:             "unknown flag",
			args:             []string{"-apply"},
			wantExit:         exitError,
			wantStderrPrefix: "flag provided but not defined: -apply\nUsage: statement-reconciliation -statement FILE -ledger FILE\n",
		},
		{
			name:             "help",
			args:             []string{"-h"},
			wantExit:         exitOK,
			wantStderrPrefix: "Usage: statement-reconciliation -statement FILE -ledger FILE\n",
		},
	}
	for _, tc := range tests {
		for _, entry := range entryPoints {
			t.Run(tc.name+"/"+entry.name, func(t *testing.T) {
				got := entry.invoke(t, tc.args)

				if got.exit != tc.wantExit {
					t.Errorf("exit status = %d, want %d", got.exit, tc.wantExit)
				}
				if got.stdout != "" {
					t.Errorf("stdout = %q, want it empty", got.stdout)
				}
				if !strings.HasPrefix(got.stderr, tc.wantStderrPrefix) {
					t.Errorf("stderr = %q, want prefix %q", got.stderr, tc.wantStderrPrefix)
				}
			})
		}
	}
}

type failingWriter struct{}

func (failingWriter) Write([]byte) (int, error) { return 0, errors.New("pipe closed") }

func TestRunReportsFailureToWriteTheReport(t *testing.T) {
	var stderr bytes.Buffer
	exit := run(fixture("testdata/reconciled"), failingWriter{}, &stderr)

	if exit != exitError {
		t.Errorf("exit status = %d, want %d: an unwritten report must not look reconciled", exit, exitError)
	}
	if want := "statement-reconciliation: writing report: pipe closed\n"; stderr.String() != want {
		t.Errorf("stderr = %q, want %q", stderr.String(), want)
	}
}

// The README shows the example command and its output. This keeps both true.
func TestREADMEShowsTheRealExample(t *testing.T) {
	readme := mustReadFile(t, "README.md")

	command := "go run . " + strings.Join(exampleArgs, " ")
	if !strings.Contains(readme, command) {
		t.Errorf("README.md does not contain the example command:\n%s", command)
	}
	if output := mustReadFile(t, "example/expected_output.txt"); !strings.Contains(readme, output) {
		t.Error("README.md does not contain example/expected_output.txt verbatim")
	}
}

func mustReadFile(t *testing.T, path string) string {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}
