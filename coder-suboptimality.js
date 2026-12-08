"use strict";

const suboptimalityCodes = ["Laplace", "KT", "NML"];
const suboptimalityMaxWords = 65536;

function suboptimalityCountTypes(alphabet, length, min, max, visit) {
  const counts = Array(alphabet).fill(0);
  function fill(symbol, remaining) {
    if (symbol === alphabet) {
      visit(counts);
      return;
    }

    const slots = alphabet - symbol - 1;
    const first = Math.max(min, remaining - slots * max);
    const last = Math.min(max, remaining - slots * min);
    for (let count = first; count <= last; count++) {
      counts[symbol] = count;
      fill(symbol + 1, remaining - count);
    }
  }
  fill(0, length);
}

function suboptimalityMultiplicity(counts, length, factorial) {
  return factorial[length] / counts.reduce((denominator, count) => denominator * factorial[count], 1n);
}

function suboptimalityHeader(length) {
  const exponent = Math.floor(Math.log2(length + 1));
  return exponent + 2 * Math.floor(Math.log2(exponent + 1)) + 1;
}

function suboptimalityCeilLogRatio(numerator, denominator) {
  const exponent = numerator.toString(2).length - denominator.toString(2).length;
  return numerator > (denominator << BigInt(exponent)) ? exponent + 1 : exponent;
}

function suboptimalityCodeModel(alphabet, length) {
  const factorial = rlFactorials(length + alphabet - 1);
  const header = suboptimalityHeader(length) + 2;
  const laplaceNormalizer = factorial[length + alphabet - 1] / (factorial[alphabet - 1] * factorial[length]);
  function laplaceBits(counts) {
    return header + suboptimalityCeilLogRatio(laplaceNormalizer * suboptimalityMultiplicity(counts, length, factorial), 1n);
  }

  const ktNumerators = [1n];
  const likelihoodWeights = [1n];
  let ktDenominator = 1n;
  for (let i = 0; i < length; i++) {
    ktDenominator *= BigInt(alphabet + 2 * i);
    ktNumerators.push(ktNumerators[i] * BigInt(2 * i + 1));
    likelihoodWeights.push(BigInt(i + 1) ** BigInt(i + 1));
  }

  const likelihoodWeight = counts => counts.reduce((product, count) => product * likelihoodWeights[count], 1n);
  let nmlNormalizer;
  const cache = new Map();
  function scores(counts) {
    const key = counts.join(",");
    if (!cache.has(key)) {
      if (nmlNormalizer === undefined) {
        // The common n^n denominator cancels in the NML probability.
        nmlNormalizer = rlFrequencyClasses(alphabet, length).reduce((sum, type) =>
          sum + type.weight * likelihoodWeight(type.counts), 0n);
      }
      const ktNumerator = counts.reduce((product, count) => product * ktNumerators[count], 1n);
      cache.set(key, {
        entropy: rlEntropyCost(counts, length),
        costs: [
          laplaceBits(counts),
          header + suboptimalityCeilLogRatio(ktDenominator, ktNumerator),
          header + suboptimalityCeilLogRatio(nmlNormalizer, likelihoodWeight(counts)),
        ],
      });
    }
    return cache.get(key);
  }
  return { factorial, laplaceBits, scores };
}

function suboptimalityBand(alphabet, length) {
  return [Math.ceil(length / (2 * alphabet)), Math.floor(3 * length / (2 * alphabet))];
}

function suboptimalityCountBand(alphabet, length) {
  const factorial = rlFactorials(length);
  const [minimum, maximum] = suboptimalityBand(alphabet, length);
  let words = 0n;
  suboptimalityCountTypes(alphabet, length, minimum, maximum, counts => {
    words += suboptimalityMultiplicity(counts, length, factorial);
  });
  return Number(words);
}

async function suboptimalityImageGroups(alphabet, required, progress) {
  let ordered = [];
  const groups = [];
  let total = 0n;
  let cutoff = Infinity;
  for (let length = 1; suboptimalityHeader(length) + 2 + Math.floor(length / 2) <= cutoff; length++) {
    // On W the paper proves H0 > 1/2, so the loop bounds every unseen cost.
    const model = suboptimalityCodeModel(alphabet, length);
    const minimum = Math.ceil(length / (4 * alphabet));
    const byCost = new Map();
    suboptimalityCountTypes(alphabet, length, minimum, length, counts => {
      const cost = model.laplaceBits(counts);
      if (cost > cutoff) return;
      if (!byCost.has(cost)) byCost.set(cost, { length, cost, types: [], size: 0n, model });
      const group = byCost.get(cost);
      const size = suboptimalityMultiplicity(counts, length, model.factorial)
        * BigInt(length - counts[0]) / BigInt(length);
      group.types.push(counts.slice());
      group.size += size;
      total += size;
    });
    groups.push(...byCost.values());

    if (total >= required) {
      ordered = groups.slice().sort((x, y) => x.cost - y.cost || x.length - y.length);
      let available = 0n;
      cutoff = ordered.find(group => (available += group.size) >= required).cost;
    }
    if (length % 4 === 0) {
      progress?.update(0.25 + 0.4 * (1 - 1 / (1 + length / 8)), "Counting image ranks");
      await nextFrame();
    }
  }
  return ordered;
}

function* suboptimalityImageWords(group, alphabet) {
  const { length, model } = group;
  const word = [];
  const types = group.types.map(counts => ({ counts, left: counts.slice() }));

  // Traverse the union of tied types in lexicographic order, with a nonzero first symbol.
  function* visit(depth, candidates) {
    if (depth === length) {
      yield { word: word.join(""), scores: model.scores(candidates[0].counts) };
      return;
    }
    for (let symbol = depth === 0 ? 1 : 0; symbol < alphabet; symbol++) {
      const next = candidates.filter(type => type.left[symbol] > 0);
      if (next.length === 0) continue;
      for (const type of next) type.left[symbol]--;
      word.push(symbol);
      yield* visit(depth + 1, next);
      word.pop();
      for (const type of next) type.left[symbol]++;
    }
  }
  yield* visit(0, types);
}

async function computeCoderSuboptimality({ alphabet, length, epsilon, programCost }, progress) {
  if (!Number.isInteger(alphabet) || alphabet < 2 || alphabet > 5 ||
      !Number.isInteger(length) || length < 2 || alphabet ** length > suboptimalityMaxWords ||
      !Number.isFinite(epsilon) || epsilon < 0.0001 || epsilon > 0.99 ||
      !Number.isSafeInteger(programCost) || programCost < 0 || programCost > 1000000) {
    throw new Error("Use A from 2 to 5, N of at least 2, at most 65,536 inputs, epsilon from 0.0001 to 0.99 and a program cost from 0 to 1,000,000 bits.");
  }

  const population = alphabet ** length;
  const [minimum, maximum] = suboptimalityBand(alphabet, length);
  const x = Math.log(1 / epsilon);
  const d = alphabet - 1;
  const threshold = (d + Math.sqrt(2 * d * x) + x) / Math.LN2;
  const model = suboptimalityCodeModel(alphabet, length);
  const worst = suboptimalityCodes.map(() => -Infinity);
  suboptimalityCountTypes(alphabet, length, 0, length, counts => {
    model.scores(counts).costs.forEach((value, code) => {
      worst[code] = Math.max(worst[code], value);
    });
  });

  let earlier = 0;
  for (let n = 0; n < length; n++) earlier += suboptimalityCountBand(alphabet, n);

  const band = [];
  const worstTotal = suboptimalityCodes.map(() => 0);
  for (let index = 0; index < population; index++) {
    const word = index.toString(alphabet).padStart(length, "0");
    const counts = Array(alphabet).fill(0);
    for (const digit of word) counts[Number(digit)]++;
    const scores = model.scores(counts);
    scores.costs.forEach((value, code) => {
      if (value === worst[code]) worstTotal[code]++;
    });
    if (counts.every(count => count >= minimum && count <= maximum)) {
      const inQ = length * Math.log2(alphabet) - scores.entropy <= threshold + 1e-10;
      band.push({ word, scores, inQ });
    }
    if ((index + 1) % 4096 === 0) {
      progress?.update(0.25 * (index + 1) / population, "Counting original sequences");
      await nextFrame();
    }
  }

  const covered = band.filter(item => item.inQ).length;
  if (covered === 0) throw new Error("The near-uniform band is empty for these parameters. Increase N or choose a smaller alphabet.");
  const endRank = BigInt(earlier + band.length);
  const groups = await suboptimalityImageGroups(alphabet, endRank, progress);
  const totals = suboptimalityCodes.map(code => ({
    code, original: 0, transformed: 0, minNet: Infinity, improved: 0, worstCovered: 0, worstImproved: 0,
  }));
  const lengthOrders = [0, 0, 0];
  const examples = [];
  let entropyGain = 0;
  let rank = 0n;
  for (const group of groups) {
    if (rank + group.size <= earlier) {
      rank += group.size;
      continue;
    }
    for (const image of suboptimalityImageWords(group, alphabet)) {
      const original = band[Number(rank) - earlier];
      rank++;
      if (original?.inQ) {
        const order = Math.sign(group.length - length);
        lengthOrders[order + 1]++;
        entropyGain += original.scores.entropy - image.scores.entropy;
        const netGains = totals.map((total, code) => {
          const before = original.scores.costs[code];
          const after = image.scores.costs[code];
          const net = before - after - programCost;
          total.original += before;
          total.transformed += after;
          total.minNet = Math.min(total.minNet, net);
          if (net > 0) total.improved++;
          if (before === worst[code]) {
            total.worstCovered++;
            if (net > 0) total.worstImproved++;
          }
          return net;
        });
        if (lengthOrders[order + 1] === 1) {
          examples.push({ original: original.word, image: image.word, order: group.length - length, netGains });
        }
      }
      if (rank === endRank) break;
      if (rank % 4096n === 0n) {
        progress?.update(0.65 + 0.35 * Number(rank) / Number(endRank), "Comparing coding costs");
        await nextFrame();
      }
    }
    if (rank === endRank) break;
  }
  if (rank !== endRank) throw new Error("The required image ranks were not found.");

  return {
    population, covered, threshold, bandSize: band.length, lengthOrders,
    entropyGain: entropyGain / covered, examples,
    rows: totals.map((total, code) => ({
      ...total,
      worst: worst[code],
      worstTotal: worstTotal[code],
      original: total.original / covered,
      transformed: total.transformed / covered,
      gross: (total.original - total.transformed) / covered,
      net: (total.original - total.transformed) / covered - programCost,
    })),
  };
}

const suboptimalityForm = typeof document === "undefined" ? null : document.querySelector("#suboptimality-form");
suboptimalityForm?.addEventListener("submit", async event => {
  event.preventDefault();
  const button = suboptimalityForm.querySelector('button[type="submit"]');
  if (button.disabled) return;
  const read = name => Number(suboptimalityForm.elements.namedItem(name).value);
  const status = document.querySelector("#suboptimality-status");
  const note = document.querySelector("#suboptimality-note");
  const progressBar = document.querySelector("#suboptimality-progress");
  const resultPanel = document.querySelector("#suboptimality-comparison");
  const print = value => value.toLocaleString("en-US", { maximumFractionDigits: 4 });
  const alphabet = read("alphabet");
  const length = read("length");
  const epsilon = read("epsilon");
  const programCost = read("program-cost");

  button.disabled = true;
  resultPanel.hidden = true;
  status.textContent = "Computing";
  note.textContent = "Matching global ranks...";
  note.classList.remove("error");
  try {
    const result = await runWithProgress(progressBar, progress => computeCoderSuboptimality({
      alphabet, length, epsilon, programCost,
    }, progress));
    const [shorter, same, longer] = result.lengthOrders;
    document.querySelector("#suboptimality-coverage").textContent =
      `${print(result.covered)} / ${print(result.population)} (${print(100 * result.covered / result.population)}%)`;
    document.querySelector("#suboptimality-entropy").textContent = `${print(result.entropyGain)} bits`;
    document.querySelector("#suboptimality-lengths").textContent = [shorter, same, longer].map(print).join(" / ");

    function renderRows(selector, rows) {
      document.querySelector(selector).replaceChildren(...rows.map(cells => {
        const row = document.createElement("tr");
        cells.forEach(value => row.insertCell().textContent = value);
        return row;
      }));
    }
    renderRows("#suboptimality-costs", result.rows.map(row => [
      row.code, print(row.original), print(row.transformed), print(row.gross),
      print(row.net), print(row.minNet), `${print(100 * row.improved / result.covered)}%`,
    ]));
    renderRows("#suboptimality-worst", result.rows.map(row => [
      row.code, print(row.worst), print(row.worstTotal), print(row.worstCovered), print(row.worstImproved),
    ]));
    renderRows("#suboptimality-examples", result.examples.map(example => [
      example.original, example.image, print(example.order), ...example.netGains.map(print),
    ]));
    status.textContent = "Completed";
    note.textContent = `A = ${alphabet}, N = ${length}, program cost = ${print(programCost)} bits. Compared all ${print(result.covered)} words in Q. The wider band B contains ${print(result.bandSize)} words. Entropy deficit threshold: ${print(result.threshold)} bits.`;
    resultPanel.hidden = false;
  } catch (error) {
    status.textContent = "Check parameters";
    note.textContent = error.message;
    note.classList.add("error");
  } finally {
    button.disabled = false;
  }
});
