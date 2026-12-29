"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const core = require("../core.js");

const SAMPLE = fs.readFileSync(path.join(__dirname, "fixtures", "score.txt"), "utf8");
const DEMO = require("../sample.js");
const SHARP = core.spellingsFromBits("sharp");
const FLAT = core.spellingsFromBits("flat");

function pitchesOf(text) {
  return core.parseScore(text).notes.map((note) => note.pitch);
}

test("the browser demo string and the plain-text fixture are identical", () => {
  assert.equal(DEMO, SAMPLE);
  assert.equal(DEMO.length, 672);
});

test("ships with the user's complete score as a fixture and parses every note", () => {
  const parsed = core.parseScore(SAMPLE);
  assert.equal(parsed.noteCount, 372);
  assert.equal(parsed.notes.filter((note) => note.pitch < 0).length > 0, true);
  assert.equal(parsed.notes.some((note) => note.pitch >= 12), false);
  assert.match(SAMPLE, /下一段吹三遍/);
});

test("fixed-do maps 1–7 to C–B and # raises / b lowers by a semitone", () => {
  assert.deepEqual(pitchesOf("1 2 3 4 5 6 7"), [0, 2, 4, 5, 7, 9, 11]);
  assert.deepEqual(pitchesOf("#1 #2 #3 #4 #5 #6 #7"), [1, 3, 5, 6, 8, 10, 12]);
  assert.deepEqual(pitchesOf("b1 b2 b3 b4 b5 b6 b7"), [-1, 1, 3, 4, 6, 8, 10]);
  assert.deepEqual(pitchesOf("#3 4 b4 3"), [5, 5, 4, 4]);
});

test("octave brackets nest and accumulate", () => {
  assert.deepEqual(pitchesOf("1 [1] [[1]] (1) ((1))"), [0, 12, 24, -12, -24]);
  assert.deepEqual(pitchesOf("([1]) [(1)]"), [0, 0]);
  assert.deepEqual(pitchesOf("(#3) [#3]"), [-7, 17]);
});

test("consecutive notes share a bracket and whitespace inside brackets still changes octave", () => {
  const parsed = core.parseScore("(123) [4 5]");
  assert.deepEqual(parsed.notes.map((note) => note.pitch), [-12, -10, -8, 17, 19]);
  assert.equal(core.renderScore(parsed.tokens, 0, SHARP), "(123) [#3] [5]");
});

test("text outside the notation is preserved verbatim, including the performer's note", () => {
  const text = "第一行: (12)  \n下一段吹三遍\r\n  结尾 [3]！\n";
  const parsed = core.parseScore(text);
  const output = core.renderScore(parsed.tokens, 2, SHARP);
  assert.equal(output.includes("第一行: "), true);
  assert.equal(output.includes("下一段吹三遍\r\n  结尾 "), true);
  assert.equal(output.endsWith("！\n"), true);
  assert.equal(core.renderScore(parsed.tokens, 0, SHARP), "第一行: (12)  \n下一段吹三遍\r\n  结尾 [3]！\n");
});

test("the full sample keeps all prose, spacing and line breaks after transposition", () => {
  const parsed = core.parseScore(SAMPLE);
  for (const shift of [-7, -2, 0, 1, 13]) {
    const output = core.renderScore(parsed.tokens, shift, SHARP);
    assert.equal(output.split("\n").length, SAMPLE.split("\n").length);
    assert.equal(output.includes("\n下一段吹三遍\n"), true);
    if (shift === -2) assert.equal(output.startsWith("321(6) 231\n"), true);
    assert.equal(output.endsWith("\n") === SAMPLE.endsWith("\n"), true);
  }
});

test("raising E one semitone spells F as #3, and lowering F spells E as b4, in the two presets", () => {
  const parsed = core.parseScore("3 4");
  assert.equal(core.renderScore(parsed.tokens, 1, SHARP), "#3 #4");
  assert.equal(core.renderScore(parsed.tokens, -1, FLAT), "b3 b4");
  assert.equal(core.renderScore(parsed.tokens, 0, SHARP), "3 #3");
  assert.equal(core.renderScore(parsed.tokens, 0, FLAT), "b4 4");
});

test("all-sharp and all-flat cover twelve distinct pitch classes without ambiguous output", () => {
  const sharp = Object.values(SHARP);
  const flat = Object.values(FLAT);
  assert.equal(new Set(sharp).size, 12);
  assert.equal(new Set(flat).size, 12);
  assert.equal(sharp.join(" "), "1 #1 2 #2 3 #3 #4 5 #5 6 #6 7");
  assert.equal(flat.join(" "), "1 b2 2 b3 b4 4 b5 5 b6 6 b7 7");
  assert.equal(sharp.some((symbol) => symbol.includes("b")), false);
  assert.equal(flat.some((symbol) => symbol.includes("#")), false);
});

test("the confirmed C-to-D example becomes 2 3 #4 in fixed-do output", () => {
  const source = core.parseScore("1 2 3");
  const shift = core.nearestDelta(0, 2);
  assert.equal(shift, 2);
  assert.equal(core.renderScore(source.tokens, shift, SHARP), "2 3 #4");
  assert.equal(core.renderScore(source.tokens, shift, FLAT), "2 b4 b5");
  assert.equal(core.renderScore(core.parseScore("3 2 #1").tokens, 2, SHARP), "#4 3 #2");
});

test("crossing an octave boundary uses the canonical octave bracket", () => {
  assert.equal(core.renderScore(core.parseScore("7").tokens, 1, SHARP), "[1]");
  assert.equal(core.renderScore(core.parseScore("[1]").tokens, -1, SHARP), "7");
  assert.equal(core.renderScore(core.parseScore("[7]").tokens, 1, SHARP), "[[1]]");
  assert.equal(core.renderScore(core.parseScore("1").tokens, -1, SHARP), "(7)");
  assert.equal(core.renderScore(core.parseScore("(1)").tokens, -1, SHARP), "((7))");
  assert.equal(core.renderScore(core.parseScore("1").tokens, -2, FLAT), "(b7)");
  assert.equal(core.renderScore(core.parseScore("#1").tokens, 11, FLAT), "[1]");
});

test("raising then lowering by the same number of semitones restores sounding pitches", () => {
  const original = pitchesOf(SAMPLE);
  for (const amount of [1, 2, 3, 5, 6, 7, 11, 12]) {
    const up = core.renderScore(core.parseScore(SAMPLE).tokens, amount, SHARP);
    const back = core.renderScore(core.parseScore(up).tokens, -amount, SHARP);
    assert.deepEqual(pitchesOf(back), original);
  }
});

test("every rendered output re-parses to exactly the shifted sounding pitches", () => {
  const parsed = core.parseScore(SAMPLE);
  const original = parsed.notes.map((note) => note.pitch);
  for (let shift = -25; shift <= 25; shift += 1) {
    for (const spellings of [SHARP, FLAT]) {
      const output = core.renderScore(parsed.tokens, shift, spellings);
      assert.deepEqual(pitchesOf(output), original.map((pitch) => pitch + shift), `shift ${shift}`);
    }
  }
});

test("input is read as fixed pitch, not transposed according to a movable-do key", () => {
  // The same degrees always mean the same notes before a transposition is requested.
  assert.equal(core.renderScore(core.parseScore("1 2 3 #4 5 6 7").tokens, 0, SHARP), "1 2 3 #4 5 6 7");
});

test("per-pitch enharmonic choices can mix sharp and flat spellings", () => {
  const bits = core.PRESET_BITS.sharp.slice();
  bits[core.SPELLING_PCS.indexOf(5)] = 1; // Keep F as 4 while retaining the other sharp-side spellings.
  assert.equal(core.spellingPreset(bits), "custom");
  const mixed = core.spellingsFromBits(bits);
  assert.equal(mixed[5], "4");
  assert.equal(mixed[3], "#2");
  assert.equal(mixed[4], "3");
  assert.equal(core.renderScore(core.parseScore("4 3 #3").tokens, 0, mixed), "4 3 4");
  assert.throws(() => core.spellingsFromBits([0, 0]), TypeError);
  assert.throws(() => core.spellingsFromBits([0, 0, 0, 2, 0, 0, 0]), TypeError);
});

test("malformed notation reports the line and column instead of silently corrupting the score", () => {
  assert.throws(() => core.parseScore("1 2\n# 3"), (error) => {
    assert.equal(error instanceof core.ScoreParseError, true);
    assert.equal(error.line, 2);
    assert.equal(error.column, 1);
    assert.match(error.message, /变音号/);
    return true;
  });
  assert.throws(() => core.parseScore("(1 2]"), (error) => error.line === 1 && error.column === 5 && /不匹配/.test(error.message));
  assert.throws(() => core.parseScore("1 2)"), (error) => error.line === 1 && error.column === 4);
  assert.throws(() => core.parseScore("1\n(2"), (error) => error.line === 2 && error.column === 1);
});

test("the reference-style scale score finds D Ionian for the sample", () => {
  const parsed = core.parseScore(SAMPLE);
  const analysis = core.analyzeTonality(parsed);
  assert.equal(core.keyLabel(analysis.best.tonic, analysis.best.mode), "D 伊奥尼亚（大调）");
  assert.equal(analysis.best.referenceScore, 368);
  assert.equal(analysis.best.inScale, 370);
  assert.equal(analysis.best.outOfScale, 2);
  assert.equal(analysis.best.fit, 370 / 372);
  assert.equal(analysis.total, 372);
});

test("auto mode resolves relative modes with tonal emphasis while manual mode follows the reference-site filter", () => {
  const parsed = core.parseScore(SAMPLE);
  assert.equal(core.analyzeTonality(parsed, "dorian").best.mode, "dorian");
  assert.equal(core.keyLabel(core.analyzeTonality(parsed, "dorian").best.tonic, "dorian", true), "E 多利亚");
  assert.equal(core.analyzeTonality(parsed, "ionian").best.tonic, 2);
  for (const mode of core.MODES) {
    const result = core.analyzeTonality(parsed, mode.id);
    assert.equal(result.best.mode, mode.id);
    assert.equal(result.best.referenceScore, 368);
  }
});

test("short major, minor and modal phrases pick plausible tonic and mode", () => {
  const cases = [
    ["1 2 3 4 5 6 7", 0, "ionian"],
    ["1 2 3 4 5 6 7 [1]", 0, "ionian"],
    ["6 7 [1] [2] [3] [2] [1] 7 6", 9, "aeolian"],
    ["2 3 4 5 6 7 [1] [2]", 2, "dorian"],
    ["5 6 7 [1] [2] [3] [4] [5]", 7, "mixolydian"],
    ["1 2 3 #4 5 6 7 [1]", 0, "lydian"],
  ];
  for (const [text, tonic, mode] of cases) {
    const result = core.analyzeTonality(core.parseScore(text));
    assert.equal(result.best.tonic, tonic, text);
    assert.equal(result.best.mode, mode, text);
  }
});

test("recommended key for the sample is C, with two chromatic notes and four slide changes", () => {
  const parsed = core.parseScore(SAMPLE);
  const ranked = core.recommendTargets(parsed, 2);
  assert.equal(ranked.length, 12);
  assert.equal(ranked[0].tonic, 0);
  assert.equal(ranked[0].delta, -2);
  assert.equal(ranked[0].chromaticCount, 2);
  assert.equal(ranked[0].switches, 4);
  assert.equal(ranked[1].tonic, 5);
  assert.equal(ranked[1].chromaticCount, 29);
  assert.equal(new Set(ranked.map((row) => row.tonic)).size, 12);
});

test("nearest key interval behaves around the tritone and for semitone neighbours", () => {
  assert.equal(core.nearestDelta(2, 0), -2);
  assert.equal(core.nearestDelta(0, 2), 2);
  assert.equal(core.nearestDelta(11, 0), 1);
  assert.equal(core.nearestDelta(0, 7), -5);
  assert.equal(core.nearestDelta(0, 6), 6);
  assert.equal(core.nearestDelta(2, 8), 6);
  assert.equal(core.formatDelta(0), "不移调");
  assert.equal(core.formatDelta(-2), "降 2 个半音");
  assert.equal(core.formatDelta(7), "升 7 个半音");
});

test("empty input and rests are handled without fabricated analysis", () => {
  const empty = core.parseScore("  \n下一段吹三遍\n0 0");
  assert.equal(empty.noteCount, 0);
  assert.equal(core.analyzeTonality(empty).best, null);
  assert.deepEqual(core.recommendTargets(empty, 0), []);
  assert.equal(core.renderScore(empty.tokens, 5, SHARP), "  \n下一段吹三遍\n0 0");
});
