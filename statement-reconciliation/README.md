# Statement reconciliation

A small read-only Go CLI that compares a provider statement with an internal
ledger export and reports every reference on which the two disagree.

This is an independent work sample. All data in it is synthetic. The program
opens two input files for reading and prints a text report. It does not write
balances, correct ledgers, touch wallets or payment systems, send transactions,
use credentials or make network calls. It depends only on the Go standard
library.

## Run the example

Needs Go 1.22 or newer.

```sh
cd statement-reconciliation
go run . -statement example/provider_statement.csv -ledger example/internal_ledger.csv
```

The example files hold four clean matches and one finding of each kind. The
command prints the report below and exits with status 1, because there are
findings. The same text is kept in `example/expected_output.txt`, and a test
fails if this README and the program ever disagree.

```text
Statement reconciliation

Records read
  provider statement    8
  internal ledger       9

Denominations (amounts are compared as integers of each asset's smallest unit)
  BTC   8 decimals, 1 unit = 0.00000001 BTC
  ETH   18 decimals, 1 unit = 0.000000000000000001 ETH
  EUR   2 decimals, 1 unit = 0.01 EUR
  USDC  6 decimals, 1 unit = 0.000001 USDC

References
  matched               4
  duplicate reference   1
  amount mismatch       1
  asset mismatch        1
  missing in ledger     1
  missing in statement  1

Duplicate reference: used more than once on one side, so none of its records were matched
  PRV-1008
    statement line 9: -1.500000000000000000 ETH (-1500000000000000000 units), 2026-01-20T18:20:33Z
    ledger    line 9: -1.500000000000000000 ETH (-1500000000000000000 units), 2026-01-20T18:20:36Z
    ledger    line 10: -1.500000000000000000 ETH (-1500000000000000000 units), 2026-01-20T18:21:02Z

Amount mismatch: same reference and asset, different amount
  PRV-1004
    statement line 5: -120.500000 USDC (-120500000 units), 2026-01-08T08:00:12Z
    ledger    line 5: -120.050000 USDC (-120050000 units), 2026-01-08T08:00:15Z
    ledger minus statement: 0.450000 USDC (450000 units)

Asset mismatch: same reference, different asset, so amounts are not compared
  PRV-1006
    statement line 7: 75.250000 USDC (75250000 units), 2026-01-12T13:45:00Z
    ledger    line 7: 75.25 EUR (7525 units), 2026-01-12T13:45:03Z

Missing in ledger: in the provider statement only
  PRV-1007
    statement line 8: 0.01000000 BTC (1000000 units), 2026-01-15T07:30:00Z

Missing in statement: in the internal ledger only
  PRV-1009
    ledger    line 8: 1000.000000 USDC (1000000000 units), 2026-01-18T14:22:10Z

Result: NOT RECONCILED (4 of 9 references matched)
```

## Input files

Both files are CSV with a required header line and exactly these columns, in
this order.

**Provider statement** (`-statement`): what the provider says happened on the
account.

| Column | Content |
| --- | --- |
| `reference` | The provider's transaction reference. This is the matching key. |
| `asset` | An asset code from the denomination table below. |
| `amount` | Signed decimal in whole units of the asset, such as `-120.500000`. |
| `booked_at` | RFC 3339 timestamp. |

**Internal ledger** (`-ledger`): what the ledger recorded for the same account.

| Column | Content |
| --- | --- |
| `provider_reference` | The provider reference stored with the ledger entry. This is the matching key. |
| `asset` | An asset code from the denomination table below. |
| `amount_minor` | Signed integer count of the asset's smallest unit, such as `-120500000`. |
| `posted_at` | RFC 3339 timestamp. |

A reference is 1 to 64 characters from `A-Z a-z 0-9 . _ : -`.

### Denominations

| Asset | Decimals | One smallest unit |
| --- | --- | --- |
| BTC | 8 | 0.00000001 BTC (satoshi) |
| ETH | 18 | 0.000000000000000001 ETH (wei) |
| EUR | 2 | 0.01 EUR (cent) |
| USDC | 6 | 0.000001 USDC |

This table is defined once, in `internal/money/money.go`. An asset that is not
in it is an input error: the tool never guesses a denomination.

## How amounts are compared

Every amount becomes an integer count of its asset's smallest unit before
anything is compared. No floating point is used anywhere.

- A statement decimal is converted by padding its fraction to the asset's
  decimals, so `0.25` BTC becomes `25000000`. There is no arithmetic that
  could lose precision.
- Integers are `math/big`, because ordinary amounts overflow `int64` at 18
  decimals: 10 ETH is 10^19 wei.
- A statement amount with more decimal places than the asset has is an input
  error. Amounts are never rounded or truncated.
- Two amounts are equal only if they have the same asset and the same integer.
  The same integer of a different asset is an asset mismatch, not a match.

## How each reference is classified

Every distinct reference gets exactly one status. The checks run in this order.

1. **Duplicate reference.** The reference occurs more than once in the
   statement or more than once in the ledger. This is decided before any
   matching. No record with that reference is paired, even if one copy agrees
   with the other side, because the tool cannot know which copy is the real
   counterpart. The report lists every record that carries the reference.
2. **Missing in ledger** or **missing in statement.** The reference occurs on
   one side only.
3. **Asset mismatch.** One record on each side, with different assets. The
   amounts are in different units, so they are not compared.
4. **Amount mismatch.** One record on each side, same asset, different
   integer amount. The report shows ledger minus statement.
5. **Matched.** One record on each side, same asset, same integer amount.

## Output and exit status

The report goes to standard output and errors go to standard error.

| Exit status | Meaning |
| --- | --- |
| 0 | Every reference matched. |
| 1 | At least one reference has a finding. |
| 2 | Bad usage, an unreadable file or malformed input. No report is printed. |

`go run` prints a non-zero status as `exit status N` and then exits with 1
itself. To get the status directly, run `go build` and call the binary.

The output is deterministic: the same input bytes always give the same output
bytes. Findings are ordered by reference in byte order, and the records inside
a finding in file order, statement first. The report contains no file paths, no
current time and nothing that depends on locale or map iteration order.

## Malformed input

A file that cannot be fully understood is not reconciled at all. The run stops
at the first malformed line, prints the file, line, column and reason, and
exits with status 2:

```text
$ go run . -statement testdata/statement_excess_precision/provider_statement.csv -ledger testdata/statement_excess_precision/internal_ledger.csv
statement-reconciliation: testdata/statement_excess_precision/provider_statement.csv:3: column amount: "0.123456789" has 9 decimal places but BTC has only 8; amounts are never rounded
exit status 2
```

Values quoted in an error are escaped, so control characters in a bad file
cannot reach the terminal.

## Assumptions

- The provider reference is the only matching key, and it is compared byte for
  byte. There is no fuzzy matching on amount or time.
- One statement record corresponds to exactly one ledger entry. A transfer
  that the ledger booked as two entries under one reference is reported as a
  duplicate for a person to review. The tool does not add entries together.
- Both files use the same sign convention: positive is a credit to the account
  held at the provider, negative is a debit.
- Both files cover the same account and the same period. Timestamps are
  validated and printed for context but never compared, so a cut-off
  difference appears as a missing counterpart.
- An asset code has one denomination. A system that holds one asset on
  networks with different decimals would key the table on asset and network.
- A duplicate reference is a finding, not an input error. The file is well
  formed, and a double-booked reference is what a reconciliation is for.
- Only the first malformed line is reported.
- Two valid files with no records reconcile trivially and exit with status 0.
  The report prints the record counts; checking that an export is complete is
  left to the caller.
- Files are read fully into memory, which suits statement-sized inputs.

## Code and tests

| Path | Contents |
| --- | --- |
| `main.go` | Flags, file opening, exit status. |
| `internal/money` | Asset denominations and exact amounts. |
| `internal/input` | Strict CSV parsing of both files into validated records. |
| `internal/reconcile` | Duplicate detection and matching. Pure functions. |
| `internal/report` | Text rendering. |
| `example/` | The runnable example and its expected output. |
| `testdata/` | Further fixture files used by the tests. |

```sh
go test -count=1 ./...
go vet ./...
```

- `internal/money`, `internal/input` and `internal/reconcile` have table-driven
  tests with hand-written expectations, including every malformed-input
  message.
- `main_test.go` runs each command-line case twice: through `run` in the test
  process, and through the real `main` in a child process, checking standard
  output, standard error and the exit status. The cases use the fixture files
  in `example/` and `testdata/`.
