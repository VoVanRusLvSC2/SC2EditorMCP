import assert from "node:assert/strict";
export async function verifyTextRoundTrip(root, session) {
  const styleFile = "Base.SC2Data/UI/FontStyles.SC2Style",
    stringFiles = {
      enUS: "enUS.SC2Data/LocalizedData/GameStrings.txt",
      ruRU: "ruRU.SC2Data/LocalizedData/GameStrings.txt",
    },
    id = "RelaySubtitle",
    key = "Dialog/Relay/Incoming";
  const operations = [
    {
      op: "style.add",
      id,
      template: "StandardExtendedTemplate",
      values: { font: "#FontStandardExtended", height: 28, hjustify: "Center", vjustify: "Middle" },
    },
    {
      op: "text.setLocalized",
      key,
      values: { enUS: "Signal detected.", ruRU: "Сигнал обнаружен." },
    },
  ];

  const read = async (call, file) =>
    (await call("text.inspect", { kind: "text", file, key })).entry.value;
  await session(root, async (call) => {
    const result = await call("text.apply", {
      styleFile,
      stringFiles,
      operations,
      dryRun: false,
      stage: false,
    });
    assert(
      result.accepted && result.files.length === 3 && result.files.every((row) => row.changed),
    );
  });
  await session(root, async (call) => {
    const { styles } = await call("text.inspect_styles", { file: styleFile, names: [id] });
    assert.equal(styles[0].name, id);
    assert.equal(Number(styles[0].declared.height.nativeValue), 28);
    for (const [locale, file] of Object.entries(stringFiles))
      assert.equal(await read(call, file), operations[1].values[locale]);
    const value = "Получен сигнал.";
    const plan = await call("text.translate_map", {
      sourceLocale: "enUS",
      targetLocale: "ruRU",
      provider: "glossary",
      tables: ["GameStrings"],
      keys: [key],
      overrides: [{ table: "GameStrings", key, value }],
      overwrite: true,
      dryRun: false,
      stage: true,
    });
    assert(plan.translated === 1 && plan.staged && !plan.saved);
    const file = stringFiles.ruRU;
    assert.equal(await read(call, file), value);
    assert.equal((await call("text.diff", { files: [file] })).files[0].changed, true);
    assert.equal((await call("modkit.discard", { file })).discarded, true);
    assert.equal(await read(call, file), operations[1].values.ruRU);
  });
  await session(root, async (call) => {
    assert.equal(await read(call, stringFiles.ruRU), operations[1].values.ruRU);
    assert.equal(await read(call, stringFiles.enUS), operations[1].values.enUS);
  });
}
