import { app, Menu, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import type { Say } from './words'

const mac = process.platform === 'darwin'

/** `openFolder`: the File menu's. The roles give copying and pasting its shortcuts on a Mac. */
export function setMenu(say: Say, window: () => BrowserWindow | null, openFolder: () => void): void {
  const name = app.name
  /**
   * The chart's undo is the page's own (the code editor's), not the browser's: choosing it from
   * the menu presses its key there. A key the page did not want gets here as an accelerator, and
   * then it is a box's own.
   */
  const step = (label: string, back: boolean): MenuItemConstructorOptions => ({
    label,
    accelerator: back ? 'CmdOrCtrl+Z' : mac ? 'Shift+Cmd+Z' : 'Ctrl+Y',
    click(_item, _window, event) {
      const page = window()?.webContents
      if (!page) return
      if (event.triggeredByAccelerator) {
        if (back) page.undo()
        else page.redo()
        return
      }
      const modifiers: ('meta' | 'control' | 'shift')[] = [mac ? 'meta' : 'control', ...(back ? [] : ['shift' as const])]
      for (const type of ['keyDown', 'keyUp'] as const) page.sendInputEvent({ type, keyCode: 'Z', modifiers })
    },
  })
  const separator: MenuItemConstructorOptions = { type: 'separator' }
  const template: MenuItemConstructorOptions[] = [
    ...(mac
      ? [
          {
            label: name,
            submenu: [
              { role: 'about' as const, label: say('MenuAbout', name) },
              separator,
              { role: 'services' as const, label: say('MenuServices') },
              separator,
              { role: 'hide' as const, label: say('MenuHide', name) },
              { role: 'hideOthers' as const, label: say('MenuHideOthers') },
              { role: 'unhide' as const, label: say('MenuShowAll') },
              separator,
              { role: 'quit' as const, label: say('MenuQuit', name) },
            ],
          },
        ]
      : []),
    {
      label: say('MenuFile'),
      submenu: [
        { label: say('MenuOpenFolder'), accelerator: 'CmdOrCtrl+O', click: openFolder },
        separator,
        mac ? { role: 'close', label: say('MenuClose') } : { role: 'quit', label: say('MenuQuit', name) },
      ],
    },
    {
      label: say('MenuEdit'),
      submenu: [
        step(say('MenuUndo'), true),
        step(say('MenuRedo'), false),
        separator,
        { role: 'cut', label: say('MenuCut') },
        { role: 'copy', label: say('MenuCopy') },
        { role: 'paste', label: say('MenuPaste') },
        { role: 'selectAll', label: say('MenuSelectAll') },
      ],
    },
    {
      label: say('MenuView'),
      submenu: [
        { role: 'resetZoom', label: say('MenuZoomReset') },
        { role: 'zoomIn', label: say('MenuZoomIn') },
        { role: 'zoomOut', label: say('MenuZoomOut') },
        separator,
        { role: 'togglefullscreen', label: say('MenuFullScreen') },
        ...(app.isPackaged ? [] : [separator, { role: 'reload' as const }, { role: 'toggleDevTools' as const }]),
      ],
    },
    {
      role: 'window',
      label: say('MenuWindow'),
      submenu: [{ role: 'minimize', label: say('MenuMinimize') }, ...(mac ? [{ role: 'zoom' as const, label: say('MenuZoom') }, separator, { role: 'front' as const, label: say('MenuFront') }] : [])],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
