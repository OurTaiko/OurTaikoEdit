// Monaco with only what the chart's code needs: the editor, the parts registered below, and the
// language `tja`, whose every answer comes from the open chart's store. No other languages, no
// diff view, no command palette. Loaded by load.ts, after Monaco's own words.

import * as monaco from 'monaco-editor/editor/editor.api.js'
import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker'
import 'monaco-editor/features/codeEditor/register.js'
import 'monaco-editor/features/codicon/register.js'
import 'monaco-editor/features/clipboard/register.js'
import 'monaco-editor/features/codeAction/register.js'
import 'monaco-editor/features/comment/register.js'
import 'monaco-editor/features/contextmenu/register.js'
import 'monaco-editor/features/cursorUndo/register.js'
import 'monaco-editor/features/find/register.js'
import 'monaco-editor/features/folding/register.js'
import 'monaco-editor/features/gotoError/register.js'
import 'monaco-editor/features/hover/register.js'
import 'monaco-editor/features/inlayHints/register.js'
import 'monaco-editor/features/lineSelection/register.js'
import 'monaco-editor/features/linesOperations/register.js'
import 'monaco-editor/features/multicursor/register.js'
import 'monaco-editor/features/parameterHints/register.js'
import 'monaco-editor/features/readOnlyMessage/register.js'
import 'monaco-editor/features/toggleTabFocusMode/register.js'
import 'monaco-editor/features/wordOperations/register.js'
// The list itself; features/suggest would bring the ghost text of inline completions too.
import 'monaco-editor/editor/contrib/suggest/browser/suggestController.js'
import { palette } from '@/ui/palette'
import { LOOKS } from './colours'
import './code.css'

export { monaco }
export const LANGUAGE = 'tja'
export const THEME = 'ourtaikoedit'

window.MonacoEnvironment = { getWorker: () => new EditorWorker() }

monaco.languages.register({ id: LANGUAGE, extensions: ['.tja'] })
monaco.languages.setLanguageConfiguration(LANGUAGE, {
  comments: { lineComment: '//' },
  // A command with its #, a header, a run of notes.
  wordPattern: /#?[\p{L}\p{N}_.]+/gu,
  // Notes are full of [ ]; nothing is closed or matched by itself.
  brackets: [],
  autoClosingPairs: [],
  surroundingPairs: [],
})

monaco.editor.defineTheme(THEME, {
  base: 'vs-dark',
  inherit: true,
  rules: [
    { token: '', foreground: palette.text.slice(1) },
    ...Object.entries(LOOKS).map(([token, { colour, bold }]) => ({ token, foreground: colour.slice(1), fontStyle: bold ? 'bold' : '' })),
  ],
  colors: {
    foreground: palette.text,
    disabledForeground: palette.faint,
    descriptionForeground: palette.muted,
    errorForeground: palette.error,
    focusBorder: palette.ka,
    'icon.foreground': palette.muted,
    'editor.background': palette.base,
    'editor.foreground': palette.text,
    'editorCursor.foreground': palette.text,
    'editorLineNumber.foreground': '#64574f',
    'editorLineNumber.activeForeground': palette.muted,
    'editor.lineHighlightBackground': palette.text + '0b',
    'editor.lineHighlightBorder': '#00000000',
    'editor.selectionBackground': palette.ka + '47',
    'editor.inactiveSelectionBackground': palette.ka + '2b',
    'editor.selectionHighlightBackground': palette.ka + '1c',
    'editor.selectionHighlightBorder': '#00000000',
    'editor.findMatchBackground': palette.warning + '73',
    'editor.findMatchHighlightBackground': palette.warning + '33',
    'editor.findRangeHighlightBackground': palette.text + '0b',
    'editor.foldBackground': palette.text + '0b',
    'editor.foldPlaceholderForeground': palette.faint,
    'editorGutter.foldingControlForeground': palette.faint,
    'editorInlayHint.background': '#00000000',
    'editorInlayHint.foreground': palette.faint,
    'editorError.foreground': palette.error,
    'editorWarning.foreground': palette.warning,
    'editorInfo.foreground': palette.info,
    'editorLightBulb.foreground': palette.warning,
    'editorOverviewRuler.border': '#00000000',
    'editorOverviewRuler.errorForeground': palette.error,
    'editorOverviewRuler.warningForeground': palette.warning,
    'editorOverviewRuler.infoForeground': palette.info,
    'editorOverviewRuler.findMatchForeground': palette.warning + 'a0',
    'editorMarkerNavigation.background': palette.panel,
    'editorMarkerNavigationError.background': palette.error,
    'editorMarkerNavigationError.headerBackground': palette.raised,
    'editorMarkerNavigationWarning.background': palette.warning,
    'editorMarkerNavigationWarning.headerBackground': palette.raised,
    'editorMarkerNavigationInfo.background': palette.info,
    'editorMarkerNavigationInfo.headerBackground': palette.raised,
    'editorWidget.background': palette.raised,
    'editorWidget.foreground': palette.text,
    'editorWidget.border': palette.lineStrong,
    'editorHoverWidget.background': palette.raised,
    'editorHoverWidget.border': palette.lineStrong,
    'editorHoverWidget.highlightForeground': palette.accent,
    'editorHoverWidget.statusBarBackground': palette.panel,
    'editorSuggestWidget.background': palette.raised,
    'editorSuggestWidget.border': palette.lineStrong,
    'editorSuggestWidget.foreground': palette.text,
    'editorSuggestWidget.selectedBackground': palette.active,
    'editorSuggestWidget.selectedForeground': palette.text,
    'editorSuggestWidget.highlightForeground': palette.ka,
    'editorSuggestWidget.focusHighlightForeground': palette.ka,
    'editorActionList.background': palette.raised,
    'editorActionList.foreground': palette.text,
    'editorActionList.focusBackground': palette.active,
    'editorActionList.focusForeground': palette.text,
    'list.focusBackground': palette.active,
    'list.focusForeground': palette.text,
    'list.activeSelectionBackground': palette.active,
    'list.activeSelectionForeground': palette.text,
    'list.hoverBackground': palette.hover,
    'list.highlightForeground': palette.ka,
    'list.focusHighlightForeground': palette.ka,
    'menu.background': palette.raised,
    'menu.foreground': palette.text,
    'menu.border': palette.lineStrong,
    'menu.selectionBackground': palette.active,
    'menu.selectionForeground': palette.text,
    'menu.separatorBackground': palette.line,
    'input.background': palette.sunken,
    'input.foreground': palette.text,
    'input.border': palette.lineStrong,
    'input.placeholderForeground': palette.faint,
    'inputOption.activeBackground': palette.ka + '33',
    'inputOption.activeBorder': palette.ka,
    'inputOption.activeForeground': palette.text,
    'inputValidation.infoBackground': palette.raised,
    'inputValidation.infoBorder': palette.lineStrong,
    'inputValidation.infoForeground': palette.text,
    'inputValidation.errorBackground': palette.raised,
    'inputValidation.errorBorder': palette.error,
    'button.background': palette.accentFill,
    'button.foreground': '#ffffff',
    'toolbar.hoverBackground': palette.hover,
    'widget.shadow': '#00000066',
    'scrollbar.shadow': '#00000066',
    'scrollbarSlider.background': palette.lineStrong + '80',
    'scrollbarSlider.hoverBackground': palette.lineStrong + 'c0',
    'scrollbarSlider.activeBackground': palette.lineStrong,
    'textLink.foreground': palette.ka,
    'textLink.activeForeground': palette.ka,
    'textCodeBlock.background': palette.sunken,
    'keybindingLabel.background': palette.hover,
    'keybindingLabel.foreground': palette.muted,
    'keybindingLabel.border': palette.lineStrong,
    'keybindingLabel.bottomBorder': palette.lineStrong,
  },
})
