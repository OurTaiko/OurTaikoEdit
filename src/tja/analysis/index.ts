// TJAParser's editor API in TypeScript (C# `Runtime/`, `Documentation~/Editor-API.md`): what an
// editor of charts needs beyond playing them. The parser itself is otview/chart's, which records
// spans, problems and the source map as it reads. The C# library is the reference.

export { ReadText } from './readText'
export * from './textSpan'
export * from './tjaDiagnostic'
export * from './tjaSyntax'
export * from './chartSourceMap'
export * from './tjaAnalysis'
export * from './tjaDocument'
export * from './tjaSchema'
export * as tjaLint from './tjaLint'
export * as tjaMessages from './tjaMessages'
export * as tjaText from './tjaText'
export * as tjaCompletion from './tjaCompletion'
export * as tjaHover from './tjaHover'
export * as tjaSignatureHelp from './tjaSignatureHelp'
export * as tjaSummary from './tjaSummary'
export * as tjaFolding from './tjaFolding'
export * as tjaFormat from './tjaFormat'
export * as tjaQuickFix from './tjaQuickFix'
export * as tjaRefactor from './tjaRefactor'
export type { TjaCodeAction, TjaTextEdit } from './tjaQuickFix'
