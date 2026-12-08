"use strict";

(() => {
  const programCost = 13649;
  const exclusion = 0.0009;
  const ln2 = Math.LN2;
  const numberFormat = new Intl.NumberFormat("en-US");

  function headerBits(length) {
    const exponent = (length + 1).toString(2).length - 1;
    return exponent + 2 * ((exponent + 1).toString(2).length - 1) + 1;
  }

  function numericMargin(value) {
    return 0.000001 + 32 * Number.EPSILON * Math.abs(value);
  }

  function outsideBandBound(alphabet, length) {
    const average = length / alphabet;
    const upperRate = 1.5 * Math.log(1.5) - 0.5;
    const lowerRate = (1 - ln2) / 2;
    return alphabet * (Math.exp(-average * upperRate) + Math.exp(-average * lowerRate));
  }

  function computeCoderCertificate(a, n) {
    if (!Number.isInteger(a) || a < 2 || a > 20 || !Number.isInteger(n) || n < 2 || n > 46) {
      throw new RangeError("Choose integer exponents: 2 to 20 for a and 2 to 46 for n.");
    }

    const alphabet = 2 ** a;
    const length = 2 ** n;
    const d = alphabet - 1;
    const q = Math.floor(length / alphabet);
    const b = Math.floor(q / 2);
    const t = q - Math.ceil(q / (16 * a));
    const v = Math.floor(d * q / (128 * a));
    const lower = b;
    const upper = length / 2;
    const sMin = d * t - v;
    const sMax = d * t + v;
    const maxLength = sMax + upper;
    const minCount = Math.min(t - b, lower);

    // Appendix A: check the chain count, the geometry of W, and the cost crossing.
    if (v > d * b || (2 * v + 1) * 256 * a < 2 * d * b + 1 || minCount <= 0 ||
        4 * alphabet * minCount < maxLength || maxLength > 2 * length ||
        4 * sMin < sMin + upper || maxLength + alphabet > 6 * alphabet * (lower + 1) ||
        sMin + upper < t + b) return { status: "conditions" };

    const stirling = d * (Math.log(d) - 1) + Math.log(2 * Math.PI * d) / 2;
    const logFactorialLower = stirling + 1 / (12 * d + 1);
    const logFactorialUpper = stirling + 1 / (12 * d);
    const triangular = d * (d + 1) / 2;

    // Bound the binomial product using log(1 + i/m) <= i/m. Cancel the
    // shared log terms before computing the small overhead of the image budget.
    const imageOverhead = (d * Math.log(2 * length / (2 * b + 1)) + triangular / (2 * length)
      - logFactorialLower + Math.log(256 * a)) / ln2;
    const jump = (6 * alphabet - 1).toString(2).length + 3;
    const budgetIncrement = headerBits(2 * length) + jump + 6
      + Math.ceil(imageOverhead + numericMargin(stirling));
    const budget = length * a + budgetIncrement;
    const imageBudgetOverhead = budgetIncrement - headerBits(length);

    function upperLaplaceCost(m) {
      const binomial = (d * Math.log(m) + triangular / m - logFactorialLower) / ln2;
      return headerBits(m) + 3 + m * a + binomial;
    }

    const lowerEndpoint = upperLaplaceCost(sMax + lower);
    const m = sMin + upper;
    const upperEndpoint = headerBits(m) + 2
      + sMin * Math.log2(m / (t + b)) + upper * Math.log2(m / upper);
    const eta = 1 - outsideBandBound(alphabet, length - 1);
    const minRank = (length - 1) * a + Math.log2(eta);
    if (lowerEndpoint > budget - numericMargin(budget) ||
        upperEndpoint <= budget + numericMargin(budget) ||
        !(eta > 0 && minRank - numericMargin(minRank) > upperLaplaceCost(upper))) {
      return { status: "conditions" };
    }

    // Appendices B-D: band coverage, source redundancy, and common coder penalty.
    const beta = outsideBandBound(alphabet, length);
    const coverage = 1 - exclusion - beta;
    if (coverage <= 0) return { status: "conditions" };

    const x = -Math.log(exclusion);
    const meanUpper = Math.min(d, d / 2 + 2 * d * d / length
      + 2 * d * alphabet ** 2 / (3 * length ** 2) + length * Math.log(alphabet) * Math.min(1, beta));
    const deficit = Math.min(meanUpper + 4 * Math.sqrt(alphabet * x) + 2 * x,
      d + Math.sqrt(2 * d * x) + x) / ln2;
    const redundancy = d * n / 2 + alphabet * a / 2 - logFactorialUpper / ln2
      - d * Math.log2(2 * Math.PI) / 2 - alphabet ** 2 / (6 * length * ln2);
    const penalty = (3 * Math.log2(6) + 2 / (216 * Math.E * ln2)) * alphabet
      + (22.5 * alphabet ** 2 / length + 37.5 * alphabet ** 2 / upper) / ln2 + 2;
    const bound = redundancy - deficit - imageBudgetOverhead - programCost - penalty;
    const savingBits = Math.floor(bound - numericMargin(redundancy + deficit + penalty));
    if (savingBits < 1) return { status: "inconclusive" };
    return { status: "positive", savingBits, coverage, budget };
  }

  function init() {
    const form = document.getElementById("coder-certificate-form");
    if (!form) return;

    const preset = document.getElementById("coder-certificate-preset");
    const alphabetSummary = document.getElementById("coder-certificate-alphabet");
    const lengthSummary = document.getElementById("coder-certificate-length");
    const metrics = document.getElementById("coder-certificate-metrics");
    const gain = document.getElementById("coder-certificate-gain");
    const coverage = document.getElementById("coder-certificate-coverage");
    const note = document.getElementById("coder-certificate-note");

    function selectedExponents() {
      return preset.value.split(":").map(Number);
    }

    function refreshParameters() {
      const [a, n] = selectedExponents();
      alphabetSummary.textContent = numberFormat.format(2 ** a);
      lengthSummary.textContent = numberFormat.format(2 ** n);
      metrics.hidden = true;
      note.textContent = "Select a case and calculate the bound.";
    }

    preset.addEventListener("change", refreshParameters);
    refreshParameters();

    form.addEventListener("submit", event => {
      event.preventDefault();
      const result = computeCoderCertificate(...selectedExponents());
      metrics.hidden = result.status !== "positive";
      if (result.status === "positive") {
        gain.textContent = `At least ${numberFormat.format(result.savingBits)} bits`;
        const roundedCoverage = Math.floor((result.coverage - 1e-12) * 10000) / 100;
        coverage.textContent = `${numberFormat.format(roundedCoverage)}%`;
        note.textContent = "Numerically evaluated lower bounds. The saving applies to every sequence in the covered band.";
      } else if (result.status === "conditions") {
        note.textContent = "The sufficient conditions are not met. No saving or loss is established for these parameters.";
      } else {
        note.textContent = "The bound does not establish a positive saving. It does not show a loss.";
      }
    });
  }

  if (typeof module !== "undefined") module.exports = { computeCoderCertificate };
  if (typeof document !== "undefined") init();
})();
