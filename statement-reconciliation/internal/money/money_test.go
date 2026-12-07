package money

import (
	"fmt"
	"testing"
)

var (
	btc  = Asset{Code: "BTC", Decimals: 8}
	eth  = Asset{Code: "ETH", Decimals: 18}
	eur  = Asset{Code: "EUR", Decimals: 2}
	usdc = Asset{Code: "USDC", Decimals: 6}
	jpy  = Asset{Code: "JPY", Decimals: 0} // not in the table; exercises zero decimals
)

func TestLookupAsset(t *testing.T) {
	tests := []struct {
		code    string
		want    Asset
		wantErr string
	}{
		{code: "BTC", want: btc},
		{code: "ETH", want: eth},
		{code: "EUR", want: eur},
		{code: "USDC", want: usdc},
		{code: "DOGE", wantErr: `unknown asset "DOGE" (known: BTC, ETH, EUR, USDC)`},
		{code: "btc", wantErr: `unknown asset "btc" (known: BTC, ETH, EUR, USDC)`},
		{code: "", wantErr: `unknown asset "" (known: BTC, ETH, EUR, USDC)`},
	}
	for _, tc := range tests {
		t.Run(tc.code, func(t *testing.T) {
			got, err := LookupAsset(tc.code)
			if errText(err) != tc.wantErr {
				t.Fatalf("error = %q, want %q", errText(err), tc.wantErr)
			}
			if got != tc.want {
				t.Errorf("asset = %+v, want %+v", got, tc.want)
			}
		})
	}
}

func TestParseDecimal(t *testing.T) {
	notDecimal := func(s string) string {
		return fmt.Sprintf("%q is not a plain decimal number such as 12.50 or -0.001", s)
	}
	tests := []struct {
		name      string
		asset     Asset
		in        string
		wantUnits string
		wantErr   string
	}{
		{name: "whole and fraction", asset: usdc, in: "1250.500000", wantUnits: "1250500000"},
		{name: "short fraction is padded", asset: btc, in: "0.25", wantUnits: "25000000"},
		{name: "no fraction", asset: usdc, in: "10", wantUnits: "10000000"},
		{name: "one smallest unit", asset: btc, in: "0.00000001", wantUnits: "1"},
		{name: "negative", asset: eur, in: "-49.99", wantUnits: "-4999"},
		{name: "negative zero is zero", asset: eur, in: "-0.00", wantUnits: "0"},
		{name: "leading zeros", asset: eur, in: "007.50", wantUnits: "750"},
		{name: "beyond int64", asset: eth, in: "12.345678901234567890", wantUnits: "12345678901234567890"},
		{name: "beyond float64 precision", asset: eth, in: "100000000.000000000000000001", wantUnits: "100000000000000000000000001"},
		{name: "asset without decimals", asset: jpy, in: "500", wantUnits: "500"},

		{name: "more decimals than the asset has", asset: btc, in: "0.123456789",
			wantErr: `"0.123456789" has 9 decimal places but BTC has only 8; amounts are never rounded`},
		{name: "extra decimals are rejected even when zero", asset: eur, in: "1.500",
			wantErr: `"1.500" has 3 decimal places but EUR has only 2; amounts are never rounded`},
		{name: "fraction on asset without decimals", asset: jpy, in: "500.0",
			wantErr: `"500.0" has 1 decimal places but JPY has only 0; amounts are never rounded`},

		{name: "empty", asset: usdc, in: "", wantErr: notDecimal("")},
		{name: "exponent", asset: usdc, in: "1e3", wantErr: notDecimal("1e3")},
		{name: "thousands separator", asset: usdc, in: "1,000.00", wantErr: notDecimal("1,000.00")},
		{name: "decimal comma", asset: usdc, in: "12,50", wantErr: notDecimal("12,50")},
		{name: "plus sign", asset: usdc, in: "+5", wantErr: notDecimal("+5")},
		{name: "leading space", asset: usdc, in: " 5", wantErr: notDecimal(" 5")},
		{name: "trailing space", asset: usdc, in: "5 ", wantErr: notDecimal("5 ")},
		{name: "missing whole part", asset: usdc, in: ".5", wantErr: notDecimal(".5")},
		{name: "missing fraction", asset: usdc, in: "5.", wantErr: notDecimal("5.")},
		{name: "two points", asset: usdc, in: "1.2.3", wantErr: notDecimal("1.2.3")},
		{name: "minus only", asset: usdc, in: "-", wantErr: notDecimal("-")},
		{name: "double minus", asset: usdc, in: "--1", wantErr: notDecimal("--1")},
		{name: "hexadecimal", asset: usdc, in: "0x10", wantErr: notDecimal("0x10")},
		{name: "not a number", asset: usdc, in: "NaN", wantErr: notDecimal("NaN")},
		{name: "non-ASCII digits", asset: usdc, in: "\u0661\u0662\u0663", wantErr: notDecimal("\u0661\u0662\u0663")},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got, err := ParseDecimal(tc.asset, tc.in)
			if errText(err) != tc.wantErr {
				t.Fatalf("error = %q, want %q", errText(err), tc.wantErr)
			}
			if err != nil {
				return
			}
			if got.Asset != tc.asset || got.Units() != tc.wantUnits {
				t.Errorf("ParseDecimal(%s, %q) = %s units of %s, want %s units of %s",
					tc.asset.Code, tc.in, got.Units(), got.Asset.Code, tc.wantUnits, tc.asset.Code)
			}
			// Formatting and parsing again must give back the same amount.
			again, err := ParseDecimal(tc.asset, got.Decimal())
			if err != nil || !again.Equal(got) {
				t.Errorf("round trip through %q = %s units, %v; want %s units", got.Decimal(), again.Units(), err, got.Units())
			}
		})
	}
}

func TestParseUnits(t *testing.T) {
	notUnits := func(s string) string {
		return fmt.Sprintf("%q is not a whole number of smallest units such as 1250 or -1250", s)
	}
	tests := []struct {
		name      string
		in        string
		wantUnits string
		wantErr   string
	}{
		{name: "positive", in: "1250", wantUnits: "1250"},
		{name: "negative", in: "-1250", wantUnits: "-1250"},
		{name: "zero", in: "0", wantUnits: "0"},
		{name: "negative zero is zero", in: "-0", wantUnits: "0"},
		{name: "beyond int64", in: "12345678901234567890", wantUnits: "12345678901234567890"},

		{name: "empty", in: "", wantErr: notUnits("")},
		{name: "decimal point", in: "12.5", wantErr: notUnits("12.5")},
		{name: "exponent", in: "1e3", wantErr: notUnits("1e3")},
		{name: "plus sign", in: "+5", wantErr: notUnits("+5")},
		{name: "space", in: "1 250", wantErr: notUnits("1 250")},
		{name: "underscore separator", in: "1_250", wantErr: notUnits("1_250")},
		{name: "minus only", in: "-", wantErr: notUnits("-")},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got, err := ParseUnits(eth, tc.in)
			if errText(err) != tc.wantErr {
				t.Fatalf("error = %q, want %q", errText(err), tc.wantErr)
			}
			if err == nil && (got.Asset != eth || got.Units() != tc.wantUnits) {
				t.Errorf("ParseUnits(ETH, %q) = %s units of %s, want %s units of ETH", tc.in, got.Units(), got.Asset.Code, tc.wantUnits)
			}
		})
	}
}

func TestFormatting(t *testing.T) {
	tests := []struct {
		asset       Asset
		units       string
		wantDecimal string
		wantString  string
	}{
		{asset: btc, units: "1", wantDecimal: "0.00000001", wantString: "0.00000001 BTC"},
		{asset: btc, units: "150000000", wantDecimal: "1.50000000", wantString: "1.50000000 BTC"},
		{asset: eur, units: "-4999", wantDecimal: "-49.99", wantString: "-49.99 EUR"},
		{asset: eur, units: "-5", wantDecimal: "-0.05", wantString: "-0.05 EUR"},
		{asset: usdc, units: "0", wantDecimal: "0.000000", wantString: "0.000000 USDC"},
		{asset: eth, units: "12345678901234567890", wantDecimal: "12.345678901234567890", wantString: "12.345678901234567890 ETH"},
		{asset: jpy, units: "500", wantDecimal: "500", wantString: "500 JPY"},
	}
	for _, tc := range tests {
		t.Run(tc.wantString, func(t *testing.T) {
			a, err := ParseUnits(tc.asset, tc.units)
			if err != nil {
				t.Fatal(err)
			}
			if got := a.Decimal(); got != tc.wantDecimal {
				t.Errorf("Decimal() = %q, want %q", got, tc.wantDecimal)
			}
			if got := a.String(); got != tc.wantString {
				t.Errorf("String() = %q, want %q", got, tc.wantString)
			}
		})
	}
}

func TestEqual(t *testing.T) {
	tests := []struct {
		name string
		a, b Amount
		want bool
	}{
		{name: "same asset and units", a: NewAmount(usdc, 100), b: NewAmount(usdc, 100), want: true},
		{name: "different units", a: NewAmount(usdc, 100), b: NewAmount(usdc, 101), want: false},
		{name: "opposite sign", a: NewAmount(usdc, 100), b: NewAmount(usdc, -100), want: false},
		{name: "same units of another asset", a: NewAmount(usdc, 100), b: NewAmount(eur, 100), want: false},
		{name: "zero value equals zero value", a: Amount{}, b: Amount{}, want: true},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := tc.a.Equal(tc.b); got != tc.want {
				t.Errorf("Equal = %v, want %v", got, tc.want)
			}
			if got := tc.b.Equal(tc.a); got != tc.want {
				t.Errorf("Equal with operands swapped = %v, want %v", got, tc.want)
			}
		})
	}
}

func TestSub(t *testing.T) {
	tests := []struct {
		name      string
		a, b      Amount
		wantUnits string
		wantErr   string
	}{
		{name: "positive result", a: NewAmount(usdc, -120050000), b: NewAmount(usdc, -120500000), wantUnits: "450000"},
		{name: "negative result", a: NewAmount(btc, 1), b: NewAmount(btc, 3), wantUnits: "-2"},
		{name: "zero result", a: NewAmount(eur, 7), b: NewAmount(eur, 7), wantUnits: "0"},
		{name: "different assets", a: NewAmount(usdc, 1), b: NewAmount(eur, 1), wantErr: "cannot subtract EUR from USDC"},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got, err := tc.a.Sub(tc.b)
			if errText(err) != tc.wantErr {
				t.Fatalf("error = %q, want %q", errText(err), tc.wantErr)
			}
			if err == nil && (got.Asset != tc.a.Asset || got.Units() != tc.wantUnits) {
				t.Errorf("Sub = %s units of %s, want %s units of %s", got.Units(), got.Asset.Code, tc.wantUnits, tc.a.Asset.Code)
			}
		})
	}
}

// Sub must not change its operands: amounts are shared between records.
func TestSubLeavesOperandsUnchanged(t *testing.T) {
	a, b := NewAmount(usdc, 10), NewAmount(usdc, 4)
	if _, err := a.Sub(b); err != nil {
		t.Fatal(err)
	}
	if a.Units() != "10" || b.Units() != "4" {
		t.Errorf("after Sub, operands are %s and %s; want 10 and 4", a.Units(), b.Units())
	}
}

func TestZeroValueIsZero(t *testing.T) {
	var a Amount
	if a.Units() != "0" || a.Decimal() != "0" {
		t.Errorf("zero Amount: Units() = %q, Decimal() = %q; want \"0\" and \"0\"", a.Units(), a.Decimal())
	}
}

func errText(err error) string {
	if err == nil {
		return ""
	}
	return err.Error()
}
