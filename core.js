(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  } else {
    root.TransposerCore = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const KEY_NAMES = ["C", "C#/Db", "D", "Eb/D#", "E", "F", "F#/Gb", "G", "Ab/G#", "A", "Bb/A#", "B"];
  const WHITE_PCS = new Set([0, 2, 4, 5, 7, 9, 11]);
  const NATURAL_PC = { 1: 0, 2: 2, 3: 4, 4: 5, 5: 7, 6: 9, 7: 11 };

  const MODES = [
    { id: "ionian", name: "伊奥尼亚", alias: "大调", intervals: [0, 2, 4, 5, 7, 9, 11], prior: 0.45 },
    { id: "dorian", name: "多利亚", alias: "", intervals: [0, 2, 3, 5, 7, 9, 10], prior: 0.06 },
    { id: "phrygian", name: "弗里几亚", alias: "", intervals: [0, 1, 3, 5, 7, 8, 10], prior: 0.02 },
    { id: "lydian", name: "利底亚", alias: "", intervals: [0, 2, 4, 6, 7, 9, 11], prior: 0.02 },
    { id: "mixolydian", name: "混合利底亚", alias: "", intervals: [0, 2, 4, 5, 7, 9, 10], prior: 0.06 },
    { id: "aeolian", name: "艾奥利亚", alias: "自然小调", intervals: [0, 2, 3, 5, 7, 8, 10], prior: 0.25 },
    { id: "locrian", name: "洛克利亚", alias: "", intervals: [0, 1, 3, 5, 6, 8, 10], prior: -0.08 },
  ];
  const MODE_BY_ID = Object.fromEntries(MODES.map((mode) => [mode.id, mode]));

  const KS_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const KS_MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

  // Each pair gives the sharp-side and flat-side spelling of one sounding pitch.
  const SPELLING_VARIANTS = {
    0: ["1"],
    1: ["#1", "b2"],
    2: ["2"],
    3: ["#2", "b3"],
    4: ["3", "b4"],
    5: ["#3", "4"],
    6: ["#4", "b5"],
    7: ["5"],
    8: ["#5", "b6"],
    9: ["6"],
    10: ["#6", "b7"],
    11: ["7"],
  };
  const SPELLING_PCS = Object.keys(SPELLING_VARIANTS)
    .map(Number)
    .filter((pc) => SPELLING_VARIANTS[pc].length > 1);
  const PRESET_BITS = {
    sharp: SPELLING_PCS.map(() => 0),
    flat: SPELLING_PCS.map(() => 1),
  };

  class ScoreParseError extends Error {
    constructor(message, line, column) {
      super(message);
      this.name = "ScoreParseError";
      this.line = line;
      this.column = column;
    }
  }

  function mod(n, m) {
    return ((n % m) + m) % m;
  }

  function nearestDelta(fromTonic, toTonic) {
    const up = mod(toTonic - fromTonic, 12);
    return up > 6 ? up - 12 : up;
  }

  function normalizeBits(bits) {
    if (bits === "sharp") return PRESET_BITS.sharp.slice();
    if (bits === "flat") return PRESET_BITS.flat.slice();
    if (!Array.isArray(bits) || bits.length !== SPELLING_PCS.length) {
      throw new TypeError("等音写法参数无效");
    }
    return bits.map((bit, index) => {
      if (bit !== 0 && bit !== 1) throw new TypeError("等音写法只能取升号侧或降号侧");
      return bit;
    });
  }

  function spellingPreset(bits) {
    const normalized = normalizeBits(bits);
    if (normalized.every((bit) => bit === 0)) return "sharp";
    if (normalized.every((bit) => bit === 1)) return "flat";
    return "custom";
  }

  function spellingsFromBits(bits) {
    const normalized = normalizeBits(bits);
    return Object.fromEntries(
      Object.keys(SPELLING_VARIANTS).map((key) => {
        const pc = Number(key);
        const variants = SPELLING_VARIANTS[pc];
        if (variants.length === 1) return [pc, variants[0]];
        const index = SPELLING_PCS.indexOf(pc);
        return [pc, variants[normalized[index]]];
      })
    );
  }

  function tokenizeAccidental(ch) {
    if (ch === "#" || ch === "♯") return 1;
    if (ch === "b" || ch === "♭") return -1;
    return 0;
  }

  function parseScore(text) {
    if (typeof text !== "string") throw new TypeError("谱面必须是文本");

    const tokens = [];
    const notes = [];
    const stack = [];
    const length = text.length;
    let i = 0;
    let line = 1;
    let column = 1;
    let textBuffer = "";

    function appendText(ch) {
      textBuffer += ch;
    }

    function flushText() {
      if (!textBuffer) return;
      const last = tokens[tokens.length - 1];
      if (last && last.type === "text") last.value += textBuffer;
      else tokens.push({ type: "text", value: textBuffer });
      textBuffer = "";
    }

    function take() {
      const ch = text[i++];
      if (ch === "\n") {
        line += 1;
        column = 1;
      } else {
        column += 1;
      }
      return ch;
    }

    function octaveShift() {
      let shift = 0;
      for (const item of stack) shift += item.kind === "bracket" ? 1 : -1;
      return shift;
    }

    while (i < length) {
      const ch = text[i];
      const startLine = line;
      const startColumn = column;

      if (ch === "(" || ch === "[" ) {
        flushText();
        stack.push({ kind: ch === "(" ? "paren" : "bracket", ch, line: startLine, column: startColumn });
        take();
        continue;
      }

      if (ch === ")" || ch === "]") {
        flushText();
        const opener = stack.pop();
        const expected = ch === ")" ? "paren" : "bracket";
        if (!opener) {
          throw new ScoreParseError(`多出一个右括号 “${ch}”`, startLine, startColumn);
        }
        if (opener.kind !== expected) {
          throw new ScoreParseError(`括号不匹配：“${opener.ch}” 被 “${ch}” 闭合`, startLine, startColumn);
        }
        take();
        continue;
      }

      if (tokenizeAccidental(ch) !== 0) {
        let j = i;
        let accidental = 0;
        let symbols = 0;
        while (j < length && tokenizeAccidental(text[j]) !== 0) {
          accidental += tokenizeAccidental(text[j]);
          symbols += 1;
          j += 1;
        }
        if (j < length && text[j] >= "1" && text[j] <= "7") {
          flushText();
          const digit = Number(text[j]);
          const pitch = octaveShift() * 12 + NATURAL_PC[digit] + accidental;
          while (i <= j) take();
          const note = { type: "note", pitch, line: startLine, column: startColumn };
          tokens.push(note);
          notes.push(note);
          continue;
        }
        if (ch === "#" || ch === "♯") {
          throw new ScoreParseError(`变音号 “${ch}” 后面需要紧跟数字 1–7`, startLine, startColumn);
        }
        appendText(take());
        continue;
      }

      if (ch >= "1" && ch <= "7") {
        flushText();
        const digit = Number(ch);
        const pitch = octaveShift() * 12 + NATURAL_PC[digit];
        take();
        const note = { type: "note", pitch, line: startLine, column: startColumn };
        tokens.push(note);
        notes.push(note);
        continue;
      }

      appendText(take());
    }

    flushText();
    if (stack.length > 0) {
      const opener = stack[stack.length - 1];
      throw new ScoreParseError(`左括号 “${opener.ch}” 没有闭合`, opener.line, opener.column);
    }

    return { tokens, notes, noteCount: notes.length };
  }

  function renderScore(tokens, semitones, spellings) {
    if (!Number.isInteger(semitones)) throw new TypeError("移调量必须是整数半音");
    let output = "";
    let i = 0;

    while (i < tokens.length) {
      const token = tokens[i];
      if (token.type === "text") {
        output += token.value;
        i += 1;
        continue;
      }

      const run = [];
      while (i < tokens.length && tokens[i].type === "note") {
        run.push(tokens[i]);
        i += 1;
      }

      const groups = [];
      for (const note of run) {
        const absolute = note.pitch + semitones;
        const pc = mod(absolute, 12);
        const octave = Math.floor(absolute / 12);
        const symbol = spellings[pc];
        if (symbol === undefined) throw new RangeError(`音高类别 ${pc} 没有对应的写法`);
        const last = groups[groups.length - 1];
        if (last && last.octave === octave) last.symbols.push(symbol);
        else groups.push({ octave, symbols: [symbol] });
      }

      for (const group of groups) {
        if (group.octave < 0) {
          const wraps = "(".repeat(-group.octave);
          output += wraps + group.symbols.join("") + ")".repeat(-group.octave);
        } else if (group.octave > 0) {
          const wraps = "[".repeat(group.octave);
          output += wraps + group.symbols.join("") + "]".repeat(group.octave);
        } else {
          output += group.symbols.join("");
        }
      }
    }

    return output;
  }

  function scoreNotes(tokens) {
    return tokens.filter((token) => token.type === "note");
  }

  function keyLabel(tonic, modeId, short = false) {
    const mode = MODE_BY_ID[modeId];
    if (!mode) throw new RangeError(`未知调式：${modeId}`);
    if (short) return `${KEY_NAMES[tonic]} ${mode.alias || mode.name}`;
    return `${KEY_NAMES[tonic]} ${mode.name}${mode.alias ? `（${mode.alias}）` : ""}`;
  }

  function pearson(a, b) {
    const meanA = a.reduce((sum, value) => sum + value, 0) / a.length;
    const meanB = b.reduce((sum, value) => sum + value, 0) / b.length;
    let numerator = 0;
    let denomA = 0;
    let denomB = 0;
    for (let i = 0; i < a.length; i += 1) {
      const da = a[i] - meanA;
      const db = b[i] - meanB;
      numerator += da * db;
      denomA += da * da;
      denomB += db * db;
    }
    if (denomA === 0 || denomB === 0) return 0;
    return numerator / Math.sqrt(denomA * denomB);
  }

  function analyzeTonality(tokensOrNotes, modeFilter = "auto") {
    const notes = Array.isArray(tokensOrNotes)
      ? tokensOrNotes.filter((item) => item && typeof item.pitch === "number")
      : scoreNotes(tokensOrNotes.tokens || []);
    const total = notes.length;
    if (modeFilter !== "auto" && !MODE_BY_ID[modeFilter]) throw new RangeError(`未知调式：${modeFilter}`);
    if (total === 0) {
      return { total: 0, modeFilter, candidates: [], best: null, histogram: Array(12).fill(0) };
    }

    const histogram = Array(12).fill(0);
    const lineEnds = Array(12).fill(0);
    let lineCount = 0;
    let previousLine = null;
    let previousPc = null;
    for (const note of notes) {
      const pc = mod(note.pitch, 12);
      histogram[pc] += 1;
      if (previousLine !== null && note.line !== previousLine) {
        lineEnds[previousPc] += 1;
        lineCount += 1;
      }
      previousLine = note.line;
      previousPc = pc;
    }
    if (previousLine !== null) {
      lineEnds[previousPc] += 1;
      lineCount += 1;
    }
    const firstPc = mod(notes[0].pitch, 12);
    const lastPc = previousPc;

    const allowedModes = modeFilter === "auto" ? MODES : [MODE_BY_ID[modeFilter]];
    const candidates = [];
    for (const mode of allowedModes) {
      for (let tonic = 0; tonic < 12; tonic += 1) {
        const scale = new Set(mode.intervals.map((interval) => (tonic + interval) % 12));
        let inScale = 0;
        for (const pc of scale) inScale += histogram[pc];
        const outOfScale = total - inScale;
        const fit = inScale / total;
        const referenceScore = inScale - outOfScale;

        let centerEvidence = histogram[tonic] / total;
        centerEvidence += 0.4 * (lineEnds[tonic] / lineCount);
        if (lastPc === tonic) centerEvidence += 0.8;
        if (firstPc === tonic) centerEvidence += 0.2;

        let profileCorrelation = 0;
        if (mode.id === "ionian" || mode.id === "aeolian") {
          const profile = mode.id === "ionian" ? KS_MAJOR : KS_MINOR;
          const rotated = Array.from({ length: 12 }, (_, pc) => profile[mod(pc - tonic, 12)]);
          // A flat histogram carries no tonal centre information and must not earn a correlation bonus.
          profileCorrelation = pearson(histogram, rotated);
        }
        const tieBreak = centerEvidence + mode.prior + Math.max(0, profileCorrelation);

        candidates.push({
          tonic,
          mode: mode.id,
          inScale,
          outOfScale,
          fit,
          referenceScore,
          centerEvidence,
          profileCorrelation,
          tieBreak,
        });
      }
    }

    candidates.sort((a, b) => {
      if (b.referenceScore !== a.referenceScore) return b.referenceScore - a.referenceScore;
      if (b.tieBreak !== a.tieBreak) return b.tieBreak - a.tieBreak;
      return a.tonic - b.tonic || MODES.indexOf(MODE_BY_ID[a.mode]) - MODES.indexOf(MODE_BY_ID[b.mode]);
    });
    candidates.forEach((candidate, index) => {
      candidate.rank = index + 1;
    });

    return {
      total,
      modeFilter,
      histogram,
      candidates,
      best: candidates[0],
    };
  }

  function recommendTargets(tokensOrNotes, sourceTonic) {
    if (!Number.isInteger(sourceTonic) || sourceTonic < 0 || sourceTonic > 11) {
      throw new RangeError("原调主音必须在 0–11 之间");
    }
    const notes = Array.isArray(tokensOrNotes)
      ? tokensOrNotes.filter((item) => item && typeof item.pitch === "number")
      : scoreNotes(tokensOrNotes.tokens || []);
    if (notes.length === 0) return [];

    const rows = [];
    for (let tonic = 0; tonic < 12; tonic += 1) {
      const delta = nearestDelta(sourceTonic, tonic);
      let chromaticCount = 0;
      let switches = 0;
      let previousAltered = false;
      for (const note of notes) {
        const altered = !WHITE_PCS.has(mod(note.pitch + delta, 12));
        if (altered) chromaticCount += 1;
        if (altered !== previousAltered) switches += 1;
        previousAltered = altered;
      }
      rows.push({
        tonic,
        delta,
        chromaticCount,
        switches,
        noteCount: notes.length,
      });
    }
    rows.sort((a, b) => (
      a.chromaticCount - b.chromaticCount
      || a.switches - b.switches
      || Math.abs(a.delta) - Math.abs(b.delta)
      || a.tonic - b.tonic
    ));
    rows.forEach((row, index) => {
      row.rank = index + 1;
    });
    return rows;
  }

  function formatDelta(delta) {
    if (delta === 0) return "不移调";
    const direction = delta > 0 ? "升" : "降";
    return `${direction} ${Math.abs(delta)} 个半音`;
  }

  return {
    NOTE_NAMES,
    KEY_NAMES,
    WHITE_PCS,
    NATURAL_PC,
    MODES,
    MODE_BY_ID,
    SPELLING_VARIANTS,
    SPELLING_PCS,
    PRESET_BITS,
    ScoreParseError,
    mod,
    nearestDelta,
    normalizeBits,
    spellingPreset,
    spellingsFromBits,
    parseScore,
    renderScore,
    scoreNotes,
    keyLabel,
    analyzeTonality,
    recommendTargets,
    formatDelta,
  };
});
