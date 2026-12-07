import type { DataWorkspace } from "./workspace.js";

type DataContext = Awaited<ReturnType<DataWorkspace["context"]>>;
type PeekContext = Pick<DataContext, "objects" | "pagination" | "coverageIssues"> & {
  coveragePagination?: { total: number };
};
type Field = DataContext["objects"][number]["fields"][number];
const fieldLimit = 48;
const issueLimit = 8;

function compactValue(value?: string, link?: string) {
  return {
    value: value?.slice(0, 512),
    link: link?.slice(0, 512),
    ...(value && value.length > 512 ? { valueTruncated: true } : {}),
    ...(link && link.length > 512 ? { linkTruncated: true } : {}),
  };
}

function compactDeclaredFields(fields: Field[]) {
  const pending = [...fields].reverse();
  const entries: Array<[string, unknown]> = [];
  while (pending.length && entries.length < fieldLimit) {
    const field = pending.pop()!;
    entries.push([
      field.path,
      {
        ...compactValue(field.value, field.link),
        removed: field.attrs.removed,
        reset: field.attrs.reset,
      },
    ]);
    for (let i = field.children.length - 1; i >= 0; i--) pending.push(field.children[i]);
  }
  return {
    declaredFields: Object.fromEntries(entries),
    declaredFieldsTruncated: pending.length > 0,
  };
}

export function compactDataContext(
  context: PeekContext,
  includeFields: boolean,
): Record<string, unknown> {
  const issueCount = context.coveragePagination?.total ?? context.coverageIssues?.length ?? 0;
  return {
    objects: context.objects.map((object) => {
      const identity = {
        id: object.id,
        ctype: object.ctype,
        domain: object.domain,
        parent: object.parent,
        file: object.file,
        layer: object.layer,
        engineActive: object.engineActive,
      };
      if (!includeFields) return identity;
      const effective = object.effective;
      const fields = Object.entries(effective?.fields ?? {});
      return {
        ...identity,
        ...compactDeclaredFields(object.fields ?? []),
        fields: Object.fromEntries(
          fields.slice(0, fieldLimit).map(([name, field]) => [
            name,
            {
              ...compactValue(field.value, field.link),
              declaredBy: field.declaredBy,
              file: field.file,
              status: field.status,
              reason: field.reason,
            },
          ]),
        ),
        fieldsTruncated:
          fields.length > fieldLimit || effective?.fieldPagination.truncated === true,
        unresolvedParents: effective?.unresolvedParents,
        issues: effective?.issues,
      };
    }),
    pagination: context.pagination,
    coverage: "PARTIAL",
    scope: "Loaded XML declarations and available parents; no engine equivalence claim",
    coverageIssues: context.coverageIssues?.slice(0, issueLimit),
    coverageIssueCount: issueCount,
    coverageIssuesTruncated: issueCount > issueLimit,
  };
}
