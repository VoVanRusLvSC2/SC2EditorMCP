import { editStep, isWave } from "./nativeSteps.js";
import type { AiTriggerBinding } from "./references.js";
import type { AiDocumentIR } from "./types.js";
import { newErrors } from "../../core/newDiagnostics.js";
import { scanXml } from "../../core/xmlScanner.js";
import { AiDocument } from "./document.js";
import type { AiNativeNodeSpec, AiOperation, AiValidationReport } from "./types.js";
import { validateAiDocument } from "./validator.js";
import path from "node:path";
import { createHash } from "node:crypto";
import {
  resolveAlias,
  componentListWithAi,
  aiFilePath,
  propertyAllowed,
  nativeStructureAllowed,
} from "./mutationChecks.js";
import type { AiWorkspace } from "./workspace.js";
export type ApplyAiChangesRequest = {
  file?: string;
  componentListFile?: string;
  operations: AiOperation[];
  dryRun?: boolean;
  stage?: boolean;
  backup?: boolean;
  expectedSha256?: Record<string, string>;
  expectedSourceSha256?: Record<string, string>;
  validate?: boolean;
  allowInvalid?: boolean;
};

interface ApplyAiChangesServices {
  references: AiWorkspace["references"];
  workspace: AiWorkspace["workspace"];
  schema: AiWorkspace["schema"];
}
export async function applyAiChanges(
  services: ApplyAiChangesServices,
  request: ApplyAiChangesRequest,
) {
  if (!request.operations.length) throw new Error("ai.apply requires at least one operation");
  if (request.operations.length > 250) throw new Error("ai.apply accepts at most 250 operations");
  const aiFile = aiFilePath(request.file ?? "CustomAI");
  const componentFile = path.posix.normalize(
    (
      request.componentListFile ??
      path.posix.join(path.posix.dirname(aiFile), "ComponentList.SC2Components")
    ).replaceAll("\\", "/"),
  );
  if (componentFile !== path.posix.join(path.posix.dirname(aiFile), "ComponentList.SC2Components"))
    throw new Error(
      "AI_WRITE_SCOPE: componentListFile must be the sibling ComponentList.SC2Components",
    );
  const bindings = await services.references.triggerBindings();
  const validationBindings = bindings.map((entry) => ({ ...entry }));
  const files = [aiFile, componentFile];
  let validation: AiValidationReport | undefined;
  let aliases: Record<string, string> = {};
  let applied: Array<{ index: number; op: string; target?: string }> = [];
  let sourceSha256: Record<string, string> = {};
  const transaction = await services.workspace.applyRawTransaction(
    files,
    async (sources) => {
      sourceSha256 = Object.fromEntries(
        [...sources].map(([file, source]) => [
          file,
          createHash("sha256").update(source, "utf8").digest("hex"),
        ]),
      );
      for (const [file, expected] of Object.entries(request.expectedSourceSha256 ?? {}))
        if (sourceSha256[file] !== expected)
          throw new Error(`AI_STALE_SOURCE: effective source/draft changed since preview: ${file}`);
      const next = new Map(sources);
      const document = sources.get(aiFile)
        ? new AiDocument(sources.get(aiFile)!, aiFile)
        : AiDocument.create();
      const beforeIr = document.toIR(services.schema);
      const aliasMap = new Map<string, string>();
      applied = [];
      for (let index = 0; index < request.operations.length; index++) {
        const operation = request.operations[index];
        if (operation.op === "step.clone" || operation.op === "step.update") {
          applied.push({ index, op: operation.op, target: editStep(document, operation) });
          continue;
        }
        if ("definition" in operation) {
          const node = document.resolve(resolveAlias(operation.definition, aliasMap));
          if (node.tag !== "Definition")
            throw new Error(`${operation.op} requires Definition, received ${node.tag}`);
        }
        if ("wave" in operation) {
          const node = document.resolve(resolveAlias(operation.wave, aliasMap));
          if (node.tag !== "Wave")
            throw new Error(`${operation.op} requires Wave, received ${node.tag}`);
        }
        let target: string | undefined;
        switch (operation.op) {
          case "definition.create": {
            if (
              document.toIR(services.schema).definitions.some((entry) => entry.id === operation.id)
            )
              throw new Error(`AI definition already exists: ${operation.id}`);
            const children = Object.entries(operation.properties ?? {}).map(
              ([nativeType, value]) => {
                propertyAllowed(services.schema, nativeType, operation.allowUnconfirmedStructure);
                return { nativeType, value };
              },
            );
            const node = document.addNode(undefined, {
              nativeType: "Definition",
              attrs: { Id: operation.id },
              children,
            });
            target = document.publicId(node);
            break;
          }
          case "definition.update": {
            const selector = resolveAlias(operation.definition, aliasMap);
            const node = document.resolve(selector);
            if (node.tag !== "Definition")
              throw new Error(`definition.update requires Definition, received ${node.tag}`);
            for (const [name, value] of Object.entries(operation.properties)) {
              propertyAllowed(services.schema, name, operation.allowUnconfirmedStructure);
              document.setProperty({ nodeId: node.id }, name, value);
            }
            target = document.publicId(document.resolve(selector));
            break;
          }
          case "definition.rename": {
            const selector = resolveAlias(operation.definition, aliasMap);
            const node = document.resolve(selector);
            const oldId = node.attrs.Id ?? node.attrs.id;
            if (!oldId) throw new Error("Cannot rename a Definition without Id");
            const incoming = document.incomingReferences(oldId, services.schema, "personality");
            const triggerIncoming = bindings.filter((entry) =>
              hasDefinitionReference(entry, oldId),
            );
            if (triggerIncoming.length)
              throw new Error(
                "AI_TRIGGER_EDITING_DISABLED: definition has read-only Trigger references; rename is blocked",
              );
            if ((incoming.length || triggerIncoming.length) && !operation.updateReferences)
              throw new Error(
                `Definition '${oldId}' has ${incoming.length + triggerIncoming.length} typed incoming reference(s); set updateReferences=true`,
              );
            document.setAttribute(
              selector,
              node.attrs.Id !== undefined ? "Id" : "id",
              operation.newId,
            );
            if (operation.updateReferences) {
              document.updateTypedReferences(
                oldId,
                operation.newId,
                services.schema,
                "personality",
              );
            }
            target = `Definition:${operation.newId}`;
            break;
          }
          case "definition.clone": {
            const node = document.cloneNode(
              resolveAlias(operation.definition, aliasMap),
              operation.id,
            );
            target = document.publicId(node);
            break;
          }
          case "definition.delete": {
            const selector = resolveAlias(operation.definition, aliasMap);
            const node = document.resolve(selector);
            const id = node.attrs.Id ?? node.attrs.id ?? document.publicId(node);
            const incoming = document.incomingReferences(id, services.schema, "personality");
            const triggerIncoming = bindings.filter((entry) => hasDefinitionReference(entry, id));
            if (triggerIncoming.length)
              throw new Error(
                "AI_TRIGGER_EDITING_DISABLED: definition has read-only Trigger incoming reference(s); delete is blocked even with force",
              );
            if (!operation.force && (incoming.length || triggerIncoming.length))
              throw new Error(
                `Definition '${id}' has ${incoming.length + triggerIncoming.length} typed incoming reference(s)`,
              );
            document.removeNode(selector);
            target = id;
            break;
          }
          case "definition.reorder": {
            const selector = resolveAlias(operation.definition, aliasMap);
            if (operation.before)
              document.moveNode(selector, resolveAlias(operation.before, aliasMap), "before");
            else if (operation.after)
              document.moveNode(selector, resolveAlias(operation.after, aliasMap), "after");
            else throw new Error("definition.reorder requires before or after");
            break;
          }
          case "wave.create": {
            if (!operation.allowUnconfirmedStructure)
              throw new Error(
                "Wave nesting/creation is STRUCTURE_INFERRED; pass allowUnconfirmedStructure=true after accepting the evidence report",
              );
            const definition = document.resolve(resolveAlias(operation.definition, aliasMap));
            const children: AiNativeNodeSpec[] = Object.entries(operation.properties ?? {}).map(
              ([nativeType, value]) => ({ nativeType, value }),
            );
            if (operation.composition?.length)
              children.push({
                nativeType: "CreateUnits",
                children: operation.composition.map((entry) => ({
                  nativeType: "Unit",
                  attrs: { Type: entry.unit, Count: entry.quantity },
                })),
              });
            const node = document.addNode(document.publicId(definition), {
              nativeType: "Wave",
              attrs: { Id: operation.id },
              children,
            });
            target = document.publicId(node);
            break;
          }
          case "wave.update": {
            const selector = resolveAlias(operation.wave, aliasMap);
            const node = document.resolve(selector);
            if (node.tag !== "Wave")
              throw new Error(`wave.update requires Wave, received ${node.tag}`);
            for (const [name, value] of Object.entries(operation.properties)) {
              propertyAllowed(services.schema, name, operation.allowUnconfirmedStructure);
              document.setProperty({ nodeId: node.id }, name, value);
            }
            target = document.publicId(document.resolve(selector));
            break;
          }
          case "wave.rename": {
            const selector = resolveAlias(operation.wave, aliasMap);
            const node = document.resolve(selector);
            const oldId = node.attrs.Id ?? node.attrs.id;
            if (!oldId) throw new Error("Cannot rename a Wave without Id");
            const incoming = document.incomingReferences(oldId, services.schema, "wave");
            const triggerIncoming = bindings.filter(
              (entry) => entry.referenceKind === "aidefwave" && entry.value === oldId,
            );
            if (triggerIncoming.length)
              throw new Error(
                "AI_TRIGGER_EDITING_DISABLED: wave has read-only Trigger references; rename is blocked",
              );
            if ((incoming.length || triggerIncoming.length) && !operation.updateReferences)
              throw new Error(
                `Wave '${oldId}' has ${incoming.length + triggerIncoming.length} typed incoming reference(s); set updateReferences=true`,
              );
            document.setAttribute(
              selector,
              node.attrs.Id !== undefined ? "Id" : "id",
              operation.newId,
            );
            if (operation.updateReferences)
              document.updateTypedReferences(oldId, operation.newId, services.schema, "wave");
            target = `Wave:${operation.newId}`;
            break;
          }
          case "wave.clone": {
            const node = document.cloneNode(resolveAlias(operation.wave, aliasMap), operation.id);
            target = document.publicId(node);
            break;
          }
          case "wave.delete": {
            const selector = resolveAlias(operation.wave, aliasMap);
            const node = document.resolve(selector);
            const id = node.attrs.Id ?? node.attrs.id ?? document.publicId(node);
            const incoming = document.incomingReferences(id, services.schema, "wave");
            const triggerIncoming = bindings.filter(
              (entry) => entry.referenceKind === "aidefwave" && entry.value === id,
            );
            if (triggerIncoming.length)
              throw new Error(
                "AI_TRIGGER_EDITING_DISABLED: wave has read-only Trigger incoming reference(s); delete is blocked even with force",
              );
            if (!operation.force && incoming.length)
              throw new Error(`Wave '${id}' has ${incoming.length} typed incoming reference(s)`);
            document.removeNode(selector);
            target = id;
            break;
          }
          case "wave.reorder": {
            const selector = resolveAlias(operation.wave, aliasMap);
            if (operation.before)
              document.moveNode(selector, resolveAlias(operation.before, aliasMap), "before");
            else if (operation.after)
              document.moveNode(selector, resolveAlias(operation.after, aliasMap), "after");
            else throw new Error("wave.reorder requires before or after");
            break;
          }
          case "composition.patch": {
            if (!operation.allowUnconfirmedStructure)
              throw new Error(
                "Composition unit serialization is UNKNOWN_NEEDS_RESEARCH; pass allowUnconfirmedStructure=true and optionally unitTag from native evidence",
              );
            const wave = document.resolve(resolveAlias(operation.wave, aliasMap));
            const current = document
              .toIR(services.schema)
              .waves.find((entry) => entry.nodeId === wave.id);
            if (!current) throw new Error("composition.patch requires a Wave");
            if (operation.mode === "replace" || operation.mode === "remove")
              for (const unit of [...current.composition].reverse())
                if (
                  operation.mode === "replace" ||
                  operation.units.some((entry) => entry.unit === unit.unit)
                )
                  document.removeNode(
                    `node:${document.nodes.find((node) => document.pathOf(node) === unit.path)!.id}`,
                  );
            if (operation.mode !== "remove") {
              let container = document
                .descendants(document.resolve({ nodeId: wave.id }))
                .find((node) => node.tag === "CreateUnits");
              const pending = [...operation.units];
              if (!container) {
                const first = pending.shift();
                if (first)
                  container = document.addNode(
                    document.publicId(document.resolve({ nodeId: wave.id })),
                    {
                      nativeType: "CreateUnits",
                      children: [
                        {
                          nativeType: operation.unitTag ?? "Unit",
                          attrs: { Type: first.unit, Count: first.quantity ?? 1 },
                        },
                      ],
                    },
                  );
              }
              for (const unit of pending)
                document.addNode(document.publicId(container!), {
                  nativeType: operation.unitTag ?? "Unit",
                  attrs: { Type: unit.unit, Count: unit.quantity ?? 1 },
                });
            }
            target = document.publicId(document.resolve(resolveAlias(operation.wave, aliasMap)));
            break;
          }
          case "native.add": {
            const parent = operation.parent ? resolveAlias(operation.parent, aliasMap) : undefined;
            nativeStructureAllowed(
              services.schema,
              operation.node,
              parent ? document.resolve(parent).tag : document.root().tag,
              operation.allowUnconfirmedStructure,
            );
            const node = document.addNode(parent, operation.node);
            target = document.publicId(node);
            break;
          }
          case "native.set": {
            const selector = resolveAlias(operation.node, aliasMap);
            const parent = document.resolve(selector);
            const existing = parent.childIds.some(
              (id) => document.nodes[id].tag.toLowerCase() === operation.property.toLowerCase(),
            );
            if (!existing)
              propertyAllowed(services.schema, operation.property, operation.allowUnknown);
            else if (!services.schema.property(operation.property) && !operation.allowUnknown)
              throw new Error(
                `Unknown AI property '${operation.property}'; set allowUnknown=true only with native evidence`,
              );
            document.setProperty(selector, operation.property, operation.value);
            target = document.publicId(document.resolve(selector));
            break;
          }
          case "native.remove": {
            const selector = resolveAlias(operation.node, aliasMap);
            const node = document.resolve(selector);
            if (
              [node, ...document.descendants(node)].some(
                (entry) => entry.tag === "Definition" || isWave(entry),
              )
            )
              throw new Error(
                "Use definition.delete or wave.delete for reference-safe removal; force cannot bypass read-only Trigger guards",
              );
            target = document.publicId(node);
            document.removeNode(selector);
            break;
          }
        }
        if ("as" in operation && operation.as) {
          if (!target) throw new Error(`Operation ${index} did not produce an alias target`);
          aliasMap.set(operation.as, target);
        }
        applied.push({ index, op: operation.op, target });
      }
      next.set(aiFile, document.source);
      // Always enforce read-only Trigger links, including native removals and validation opt-outs.
      const afterIr = document.toIR(services.schema);
      const reparsed = scanXml(document.source);
      if (
        reparsed.rootIds.length !== 1 ||
        document.root().tag !== "AIData" ||
        reparsed.diagnostics.some((entry) => entry.severity === "error")
      )
        throw new Error("AI_XML_INVALID: final CustomAI must reparse with exactly one AIData root");
      assertBindings(bindings, beforeIr, afterIr);
      next.set(componentFile, componentListWithAi(next.get(componentFile) ?? ""));
      if (request.validate ?? true) {
        validation = await checkCandidate(
          services,
          aiFile,
          document,
          sources.get(aiFile),
          validationBindings,
          request.allowInvalid,
        );
      }
      aliases = Object.fromEntries([...aliasMap].map(([name, value]) => [`@${name}`, value]));
      return next;
    },
    {
      dryRun: request.dryRun ?? true,
      stage: request.stage ?? true,
      backup: request.backup ?? true,
      expectedSha256: request.expectedSha256,
      summary: `Apply ${request.operations.length} AI operations atomically`,
    },
  );
  return {
    ...transaction,
    sourceSha256,
    applied,
    aliases,
    validation,
    efficiency: {
      toolCalls: 1,
      operations: request.operations.length,
      files: transaction.files.length,
      includesValidation: request.validate ?? true,
      includesDiff: true,
    },
  };
}

async function checkCandidate(
  services: ApplyAiChangesServices,
  aiFile: string,
  document: AiDocument,
  original: string | undefined,
  validationBindings: Awaited<ReturnType<AiWorkspace["references"]["triggerBindings"]>>,
  allowInvalid?: boolean,
) {
  const validation = await validateAiDocument(
    aiFile,
    document,
    services.schema,
    services.references,
    validationBindings,
  );
  if (!validation.valid && !allowInvalid) {
    const prior = await validateAiDocument(
      aiFile,
      original ? new AiDocument(original, aiFile) : AiDocument.create(),
      services.schema,
      services.references,
      validationBindings,
    );
    const added = newErrors(prior.diagnostics, validation.diagnostics, (d) =>
      JSON.stringify([d.file, d.path, d.code, d.message]),
    );
    if (added.length)
      throw new Error(
        `AI validation failed with ${added.length} error(s): ${added
          .filter((entry) => entry.severity === "error")
          .slice(0, 5)
          .map((entry) => `${entry.path}: ${entry.message}`)
          .join("; ")}`,
      );
  }

  return validation;
}

function hasDefinitionReference(binding: AiTriggerBinding, id: string) {
  return (binding.referenceKind === "aidef" && binding.value === id) || binding.definitionId === id;
}
function assertBindings(bindings: AiTriggerBinding[], before: AiDocumentIR, after: AiDocumentIR) {
  for (const b of bindings) {
    if (!b.value || b.referenceKind === "custom-ai-function") continue;
    const targets = (ir: AiDocumentIR) =>
      b.referenceKind === "aidef"
        ? ir.definitions.filter((d) => d.id === b.value).map((d) => d.id)
        : ir.waves
            .filter(
              (w) => w.id === b.value && (!b.definitionId || w.personalityId === b.definitionId),
            )
            .map((w) => w.personalityId);
    const old = targets(before),
      next = targets(after);
    if (old.some((id) => !next.includes(id)) || (old.length === 1 && next.length > 1))
      throw new Error(
        "AI_TRIGGER_EDITING_DISABLED: operation would break a read-only Trigger reference or make it ambiguous",
      );
  }
}
