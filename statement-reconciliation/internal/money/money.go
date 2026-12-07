// Package money holds asset amounts as exact integers of each asset's smallest
// unit. Nothing in this package uses floating point, and nothing rounds.
package money

import (
	"fmt"
	"math/big"
	"strings"
)

// Asset is a currency or token together with its denomination. Decimals is the
// number of decimal places between one whole unit and the smallest unit, so
// one smallest unit is 10^-Decimals of the asset.
type Asset struct {
	Code     string
	Decimals int
}

// assets is the complete denomination table, sorted by code. An asset that is
// not listed is rejected instead of being given a guessed denomination.
var assets = []Asset{
	{Code: "BTC", Decimals: 8},  // satoshi
	{Code: "ETH", Decimals: 18}, // wei
	{Code: "EUR", Decimals: 2},  // cent
	{Code: "USDC", Decimals: 6},
}

// LookupAsset returns the asset with exactly the given code.
func LookupAsset(code string) (Asset, error) {
	known := make([]string, len(assets))
	for i, a := range assets {
		if a.Code == code {
			return a, nil
		}
		known[i] = a.Code
	}
	return Asset{}, fmt.Errorf("unknown asset %q (known: %s)", code, strings.Join(known, ", "))
}

// Amount is a signed quantity of one asset, stored as a whole number of that
// asset's smallest units. It uses math/big because ordinary amounts overflow
// int64 at 18 decimals: 10 ETH is 10^19 wei.
//
// An Amount is immutable. The zero value is zero units of the zero Asset.
type Amount struct {
	Asset Asset
	units *big.Int // nil means zero; never modified after construction
}

// NewAmount returns the given number of smallest units of asset.
func NewAmount(asset Asset, units int64) Amount {
	return Amount{Asset: asset, units: big.NewInt(units)}
}

// ParseDecimal converts a decimal string in whole units of the asset, such as
// "-0.25" for BTC, into the exact number of smallest units.
//
// The accepted form is an optional "-", digits, and optionally "." followed by
// digits. A value with more decimal places than the asset has is an error,
// even if the extra digits are zeros: the input is never rounded or truncated.
func ParseDecimal(asset Asset, s string) (Amount, error) {
	unsigned, negative := strings.CutPrefix(s, "-")
	whole, frac, hasPoint := strings.Cut(unsigned, ".")
	if !isDigits(whole) || (hasPoint && !isDigits(frac)) {
		return Amount{}, fmt.Errorf("%q is not a plain decimal number such as 12.50 or -0.001", s)
	}
	if len(frac) > asset.Decimals {
		return Amount{}, fmt.Errorf("%q has %d decimal places but %s has only %d; amounts are never rounded",
			s, len(frac), asset.Code, asset.Decimals)
	}
	// Padding the fraction to the full denomination turns the decimal into its
	// number of smallest units without any arithmetic.
	digits := whole + frac + strings.Repeat("0", asset.Decimals-len(frac))
	return fromDigits(asset, digits, negative), nil
}

// ParseUnits converts an integer string that already counts the asset's
// smallest units, such as "-25000000" for -0.25 BTC.
func ParseUnits(asset Asset, s string) (Amount, error) {
	digits, negative := strings.CutPrefix(s, "-")
	if !isDigits(digits) {
		return Amount{}, fmt.Errorf("%q is not a whole number of smallest units such as 1250 or -1250", s)
	}
	return fromDigits(asset, digits, negative), nil
}

// fromDigits requires digits to have passed isDigits.
func fromDigits(asset Asset, digits string, negative bool) Amount {
	units, _ := new(big.Int).SetString(digits, 10) // cannot fail for ASCII digits
	if negative {
		units.Neg(units)
	}
	return Amount{Asset: asset, units: units}
}

func isDigits(s string) bool {
	if s == "" {
		return false
	}
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return true
}

func (a Amount) int() *big.Int {
	if a.units == nil {
		return new(big.Int)
	}
	return a.units
}

// Units returns the number of smallest units as an integer string.
func (a Amount) Units() string {
	return a.int().String()
}

// Decimal returns the amount in whole units of the asset, always with the
// asset's full number of decimal places.
func (a Amount) Decimal() string {
	units := a.int()
	digits := new(big.Int).Abs(units).String()
	d := a.Asset.Decimals
	if len(digits) <= d {
		digits = strings.Repeat("0", d-len(digits)+1) + digits
	}
	if d > 0 {
		digits = digits[:len(digits)-d] + "." + digits[len(digits)-d:]
	}
	if units.Sign() < 0 {
		digits = "-" + digits
	}
	return digits
}

// String returns the decimal amount followed by the asset code.
func (a Amount) String() string {
	return a.Decimal() + " " + a.Asset.Code
}

// Equal reports whether a and b are the same number of smallest units of the
// same asset. Equal unit counts of different assets are not equal.
func (a Amount) Equal(b Amount) bool {
	return a.Asset == b.Asset && a.int().Cmp(b.int()) == 0
}

// Sub returns a minus b. Amounts of different assets cannot be subtracted.
func (a Amount) Sub(b Amount) (Amount, error) {
	if a.Asset != b.Asset {
		return Amount{}, fmt.Errorf("cannot subtract %s from %s", b.Asset.Code, a.Asset.Code)
	}
	return Amount{Asset: a.Asset, units: new(big.Int).Sub(a.int(), b.int())}, nil
}
