(function () {
  "use strict";

  const core = window.TransposerCore;
  const SAMPLE = window.DemoScore;
  const {
    MODES,
    KEY_NAMES,
    PRESET_BITS,
    SPELLING_PCS,
    parseScore,
    renderScore,
    spellingsFromBits,
    spellingPreset,
    nearestDelta,
    mod,
    keyLabel,
    analyzeTonality,
    recommendTargets,
    formatDelta,
    ScoreParseError,
  } = core;

  const byId = (id) => document.getElementById(id);
  const el = {
    input: byId("scoreInput"),
    output: byId("scoreOutput"),
    outputCard: document.querySelector(".output-card"),
    inputStats: byId("inputStats"),
    outputStats: byId("outputStats"),
    error: byId("scoreError"),
    loadSample: byId("loadSample"),
    clearInput: byId("clearInput"),
    copyOutput: byId("copyOutput"),
    downSemitone: byId("downSemitone"),
    upSemitone: byId("upSemitone"),
    shiftReadout: document.querySelector(".shift-readout"),
    shiftNumber: byId("shiftNumber"),
    shiftDescription: byId("shiftDescription"),
    resetShift: byId("resetShift"),
    octaveHigher: byId("octaveHigher"),
    octaveLower: byId("octaveLower"),
    spellingPreset: byId("spellingPreset"),
    spellingNote: byId("spellingNote"),
    openSpelling: byId("openSpelling"),
    sourceKey: byId("sourceKey"),
    targetKey: byId("targetKey"),
    keySummary: byId("keySummary"),
    modeFilter: byId("modeFilter"),
    analysisSection: document.querySelector(".analysis-section"),
    bestKey: byId("bestKey"),
    bestFit: byId("bestFit"),
    fitFill: byId("fitFill"),
    analysisDetail: byId("analysisDetail"),
    candidateList: byId("candidateList"),
    dialog: byId("spellingDialog"),
    spellingChoices: byId("spellingChoices"),
    closeSpelling: byId("closeSpelling"),
    closeSpellingBottom: byId("closeSpellingBottom"),
    dialogUseSharp: byId("dialogUseSharp"),
    dialogUseFlat: byId("dialogUseFlat"),
    toast: byId("toast"),
  };

  const state = {
    modeFilter: "auto",
    sourceChoice: "auto",
    targetChoice: "auto",
    registerOffset: 0,
    spellingBits: PRESET_BITS.sharp.slice(),
  };

  let latestModel = null;
  let toastTimer = 0;
  let copyTimer = 0;

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function modeOptionLabel(mode) {
    if (mode.id === "ionian") return "伊奥尼亚（大调）";
    if (mode.id === "aeolian") return "艾奥利亚（小调）";
    return mode.name;
  }

  function populateSelects() {
    const autoMode = element("option", "", "自动识别");
    autoMode.value = "auto";
    el.modeFilter.appendChild(autoMode);
    for (const mode of MODES) {
      const option = element("option", "", modeOptionLabel(mode));
      option.value = mode.id;
      el.modeFilter.appendChild(option);
    }
    el.modeFilter.value = "auto";

    const autoSource = element("option", "", "自动：等待音符");
    autoSource.value = "auto";
    el.sourceKey.appendChild(autoSource);
    KEY_NAMES.forEach((name, tonic) => {
      const option = element("option", "", `固定：${name}`);
      option.value = String(tonic);
      el.sourceKey.appendChild(option);
    });
    el.sourceKey.value = "auto";

    const autoTarget = element("option", "", "自动：等待音符");
    autoTarget.value = "auto";
    el.targetKey.appendChild(autoTarget);
    KEY_NAMES.forEach((name, tonic) => {
      const option = element("option", "", name);
      option.value = String(tonic);
      el.targetKey.appendChild(option);
    });
    el.targetKey.value = "auto";
  }

  function buildSpellingDialog() {
    SPELLING_PCS.forEach((pc) => {
      const row = element("div", "spelling-row");
      const label = element("div", "spelling-pitch");
      label.appendChild(element("strong", "", KEY_NAMES[pc]));
      label.appendChild(element("span", "", "同一音高的两种写法"));
      const toggle = element("div", "pair-toggle");
      toggle.setAttribute("role", "group");
      toggle.setAttribute("aria-label", `${KEY_NAMES[pc]} 的写法`);
      const variants = core.SPELLING_VARIANTS[pc];
      variants.forEach((symbol, side) => {
        const button = element("button", "pair-btn", symbol);
        button.type = "button";
        button.dataset.pc = String(pc);
        button.dataset.variant = String(side);
        button.dataset.side = String(side);
        button.setAttribute("aria-pressed", "false");
        toggle.appendChild(button);
      });
      row.appendChild(label);
      row.appendChild(toggle);
      el.spellingChoices.appendChild(row);
    });
  }

  function syncDialogButtons() {
    for (const button of el.spellingChoices.querySelectorAll(".pair-btn")) {
      const pc = Number(button.dataset.pc);
      const index = SPELLING_PCS.indexOf(pc);
      button.setAttribute("aria-pressed", String(state.spellingBits[index] === Number(button.dataset.variant)));
    }
  }

  function showToast(message) {
    window.clearTimeout(toastTimer);
    el.toast.textContent = message;
    el.toast.classList.add("is-visible");
    toastTimer = window.setTimeout(() => el.toast.classList.remove("is-visible"), 1900);
  }

  function countLines(text) {
    const trimmed = text.replace(/\r?\n$/, "");
    if (!trimmed) return 0;
    return trimmed.split(/\r?\n/).length;
  }

  function buildModel() {
    let parsed = null;
    let error = null;
    try {
      parsed = parseScore(el.input.value);
    } catch (caught) {
      if (caught instanceof ScoreParseError) error = caught;
      else throw caught;
    }

    const analysis = parsed ? analyzeTonality(parsed, state.modeFilter) : null;
    let sourceTonic = 0;
    let sourceMode = state.modeFilter === "auto" ? "ionian" : state.modeFilter;
    let hasDetectedKey = false;
    if (state.sourceChoice === "auto") {
      if (analysis && analysis.best) {
        sourceTonic = analysis.best.tonic;
        sourceMode = analysis.best.mode;
        hasDetectedKey = true;
      }
    } else {
      sourceTonic = Number(state.sourceChoice);
      if (analysis && analysis.best) sourceMode = analysis.best.mode;
    }

    const recommendations = parsed && parsed.noteCount > 0
      ? recommendTargets(parsed, sourceTonic)
      : [];
    let targetTonic;
    if (state.targetChoice === "auto") {
      targetTonic = recommendations.length > 0 ? recommendations[0].tonic : sourceTonic;
    } else {
      targetTonic = Number(state.targetChoice);
    }
    const actualShift = nearestDelta(sourceTonic, targetTonic) + state.registerOffset;
    const spellings = spellingsFromBits(state.spellingBits);
    const output = parsed ? renderScore(parsed.tokens, actualShift, spellings) : "";

    return {
      parsed,
      error,
      analysis,
      sourceTonic,
      sourceMode,
      hasDetectedKey,
      recommendations,
      targetTonic,
      actualShift,
      output,
      spellings,
    };
  }

  function updateReadout(model) {
    const shift = model.actualShift;
    el.shiftNumber.textContent = shift > 0 ? `+${shift}` : shift < 0 ? `−${Math.abs(shift)}` : "0";
    el.shiftReadout.classList.toggle("is-zero", shift === 0);
    el.shiftDescription.textContent = shift === 0 ? "音高保持原样" : `实际${formatDelta(shift)}`;
    el.resetShift.disabled = shift === 0;
  }

  function updateSpellingControls() {
    const preset = spellingPreset(state.spellingBits);
    for (const button of el.spellingPreset.querySelectorAll(".spell-btn")) {
      button.setAttribute("aria-pressed", String(button.dataset.preset === preset));
    }
    el.openSpelling.classList.toggle("has-custom", preset === "custom");
    if (preset === "sharp") {
      el.spellingNote.textContent = "升号写法：F 记作 #3，不使用自然 4。";
    } else if (preset === "flat") {
      el.spellingNote.textContent = "降号写法：E 记作 b4，不使用自然 3。";
    } else {
      const flatCount = state.spellingBits.filter((bit) => bit === 1).length;
      el.spellingNote.textContent = `自定义写法：已选 ${flatCount} 个降号侧、${SPELLING_PCS.length - flatCount} 个升号侧。`;
    }
    syncDialogButtons();
  }

  function updateKeySelects(model) {
    const autoSourceText = model.hasDetectedKey
      ? `自动：${keyLabel(model.analysis.best.tonic, model.analysis.best.mode, true)}`
      : "自动：等待音符";
    el.sourceKey.options[0].textContent = autoSourceText;
    const autoTarget = state.targetChoice === "auto" && model.recommendations.length > 0;
    el.targetKey.options[0].textContent = autoTarget
      ? `自动：${KEY_NAMES[model.targetTonic]}`
      : model.recommendations.length > 0
        ? `自动推荐：${KEY_NAMES[model.recommendations[0].tonic]}`
        : "自动：等待音符";
    el.sourceKey.value = state.sourceChoice;
    el.targetKey.value = state.targetChoice;

    if (model.error) {
      el.keySummary.textContent = "谱面记号待修正";
      return;
    }
    if (!model.parsed || model.parsed.noteCount === 0) {
      el.keySummary.textContent = "等待谱面，暂时没有可移调的音符";
      return;
    }

    const mode = core.MODE_BY_ID[model.sourceMode];
    const sourceName = state.sourceChoice === "auto"
      ? `${KEY_NAMES[model.sourceTonic]} ${mode.alias || mode.name}`
      : KEY_NAMES[model.sourceTonic];
    const targetRecommended = autoTarget ? "推荐 " : "";
    const octaveNote = state.registerOffset > 0
      ? "（高八度）"
      : state.registerOffset < 0
        ? "（低八度）"
        : "";
    const deltaLabel = state.registerOffset === 0 ? formatDelta(model.actualShift) : `实际${formatDelta(model.actualShift)}`;
    el.keySummary.textContent = `${sourceName} → ${targetRecommended}${KEY_NAMES[model.targetTonic]}${octaveNote} · ${deltaLabel}`;
  }

  function updateAnalysis(model) {
    el.candidateList.replaceChildren();
    if (model.error) {
      el.analysisSection.classList.add("is-idle");
      el.bestKey.textContent = "谱面待修正";
      el.bestFit.textContent = "—";
      el.fitFill.style.width = "0%";
      el.analysisDetail.textContent = `第 ${model.error.line} 行第 ${model.error.column} 列：${model.error.message}`;
      return;
    }
    const analysis = model.analysis;
    if (!analysis || !analysis.best) {
      el.analysisSection.classList.add("is-idle");
      el.bestKey.textContent = "等待音符";
      el.bestFit.textContent = "—";
      el.fitFill.style.width = "0%";
      el.analysisDetail.textContent = "输入谱子后自动识别调性。";
      return;
    }

    el.analysisSection.classList.remove("is-idle");
    const best = analysis.best;
    el.bestKey.textContent = keyLabel(best.tonic, best.mode, true);
    el.bestFit.textContent = `${(best.fit * 100).toFixed(1)}% 调内`;
    el.fitFill.style.width = `${Math.max(0, Math.min(100, best.fit * 100)).toFixed(1)}%`;
    const score = best.referenceScore > 0 ? `+${best.referenceScore}` : String(best.referenceScore);
    el.analysisDetail.textContent = `调内 ${best.inScale} · 调外 ${best.outOfScale} · 参考站计分 ${score}`;

    analysis.candidates.slice(0, 3).forEach((candidate, index) => {
      const item = element("li", `candidate${index === 0 ? " is-best" : ""}`);
      item.appendChild(element("span", "candidate-key", keyLabel(candidate.tonic, candidate.mode, true)));
      const bar = element("span", "candidate-bar");
      const fill = element("i");
      fill.style.width = `${Math.max(0, Math.min(100, candidate.fit * 100)).toFixed(1)}%`;
      bar.appendChild(fill);
      item.appendChild(bar);
      item.appendChild(element("span", "candidate-fit", `${(candidate.fit * 100).toFixed(1)}%`));
      el.candidateList.appendChild(item);
    });
  }

  function updateScorePanels(model) {
    if (model.error) {
      el.error.hidden = false;
      el.error.textContent = `第 ${model.error.line} 行第 ${model.error.column} 列：${model.error.message}`;
      el.input.setAttribute("aria-invalid", "true");
      el.inputStats.textContent = "原谱含记号错误";
      el.output.value = "";
      el.output.placeholder = "请先修正左侧原谱中提示的位置。";
      el.outputCard.classList.add("is-stale");
      el.outputStats.textContent = "等待修正原谱";
      el.copyOutput.disabled = true;
      return;
    }

    el.error.hidden = true;
    el.error.textContent = "";
    el.input.removeAttribute("aria-invalid");
    const noteCount = model.parsed.noteCount;
    el.inputStats.textContent = `${noteCount} 个音符 · ${countLines(el.input.value)} 行`;
    el.outputCard.classList.remove("is-stale");
    el.output.value = model.output;
    el.output.placeholder = "";

    if (noteCount === 0) {
      el.outputStats.textContent = "暂无可移调的音符";
      el.copyOutput.disabled = true;
      return;
    }
    el.copyOutput.disabled = false;
    const stats = model.recommendations.find((row) => row.tonic === model.targetTonic);
    el.outputStats.textContent = `${stats.chromaticCount} 个变化音 · ${stats.switches} 次变音键切换`;
  }

  function update() {
    const model = buildModel();
    latestModel = model;
    updateSpellingControls();
    updateReadout(model);
    updateKeySelects(model);
    updateAnalysis(model);
    updateScorePanels(model);
  }

  function usePreset(preset) {
    state.spellingBits = PRESET_BITS[preset].slice();
    update();
  }

  function nudgeSemitone(direction) {
    if (!latestModel) update();
    const newShift = latestModel.actualShift + direction;
    const targetTonic = mod(latestModel.sourceTonic + newShift, 12);
    state.targetChoice = String(targetTonic);
    state.registerOffset = newShift - nearestDelta(latestModel.sourceTonic, targetTonic);
    update();
  }

  function resetShift() {
    if (!latestModel) update();
    state.targetChoice = String(latestModel.sourceTonic);
    state.registerOffset = 0;
    update();
  }

  function nudgeOctave(direction) {
    state.registerOffset += direction * 12;
    update();
  }

  function selectChanged(which) {
    if (which === "source") {
      state.sourceChoice = el.sourceKey.value;
      state.registerOffset = 0;
    } else if (which === "target") {
      state.targetChoice = el.targetKey.value;
      state.registerOffset = 0;
    } else {
      state.modeFilter = el.modeFilter.value;
      state.registerOffset = 0;
    }
    update();
  }

  async function copyOutput() {
    const text = el.output.value;
    if (el.copyOutput.disabled) return;
    let copied = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch (caught) {
      copied = false;
    }
    if (!copied) {
      try {
        el.output.focus();
        el.output.select();
        el.output.setSelectionRange(0, text.length);
        copied = document.execCommand("copy");
      } catch (caught) {
        copied = false;
      }
    }
    window.clearTimeout(copyTimer);
    if (copied) {
      el.copyOutput.textContent = "已复制";
      el.copyOutput.classList.add("is-copied");
      copyTimer = window.setTimeout(() => {
        el.copyOutput.textContent = "复制结果";
        el.copyOutput.classList.remove("is-copied");
      }, 1700);
      showToast("移调结果已复制到剪贴板");
    } else {
      showToast("自动复制没有成功，请手动全选复制");
    }
  }

  function bindEvents() {
    el.input.addEventListener("input", update);
    el.loadSample.addEventListener("click", () => {
      el.input.value = SAMPLE;
      update();
      el.input.focus();
      el.input.setSelectionRange(0, 0);
      el.input.scrollTop = 0;
      showToast("已载入示例谱");
    });
    el.clearInput.addEventListener("click", () => {
      el.input.value = "";
      update();
      el.input.focus();
    });
    el.copyOutput.addEventListener("click", copyOutput);
    el.downSemitone.addEventListener("click", () => nudgeSemitone(-1));
    el.upSemitone.addEventListener("click", () => nudgeSemitone(1));
    el.resetShift.addEventListener("click", resetShift);
    el.octaveHigher.addEventListener("click", () => nudgeOctave(1));
    el.octaveLower.addEventListener("click", () => nudgeOctave(-1));
    el.sourceKey.addEventListener("change", () => selectChanged("source"));
    el.targetKey.addEventListener("change", () => selectChanged("target"));
    el.modeFilter.addEventListener("change", () => selectChanged("mode"));

    el.spellingPreset.addEventListener("click", (event) => {
      const button = event.target.closest("[data-preset]");
      if (!button) return;
      usePreset(button.dataset.preset);
    });
    el.openSpelling.addEventListener("click", () => {
      syncDialogButtons();
      if (typeof el.dialog.showModal === "function") {
        if (!el.dialog.open) el.dialog.showModal();
      } else {
        el.dialog.setAttribute("open", "");
      }
    });
    el.closeSpelling.addEventListener("click", () => el.dialog.close());
    el.closeSpellingBottom.addEventListener("click", () => el.dialog.close());
    el.dialog.addEventListener("click", (event) => {
      if (event.target === el.dialog) el.dialog.close();
    });
    el.dialogUseSharp.addEventListener("click", () => usePreset("sharp"));
    el.dialogUseFlat.addEventListener("click", () => usePreset("flat"));
    el.spellingChoices.addEventListener("click", (event) => {
      const button = event.target.closest(".pair-btn");
      if (!button) return;
      const index = SPELLING_PCS.indexOf(Number(button.dataset.pc));
      state.spellingBits[index] = Number(button.dataset.variant);
      update();
    });
  }

  el.input.value = SAMPLE;
  populateSelects();
  buildSpellingDialog();
  bindEvents();
  update();
})();
