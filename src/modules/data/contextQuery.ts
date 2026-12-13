export type DataContextQuery = {
  text?: string;
  parent?: string;
  link?: string;
  file?: string;
  ids?: string[];
  ctypes?: string[];
  domains?: string[];
  fields?: string[];
  includeRaw?: boolean;
  includeInherited?: boolean;
  includeDependencies?: boolean;
  includeReferences?: boolean;
  activeOnly?: boolean;
  offset?: number;
  limit?: number;
};
