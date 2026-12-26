const path = require('node:path')
const fs = require('node:fs')
const output = path.join(__dirname, 'assets')
fs.mkdirSync(output, { recursive: true })
for (const [source, file] of Object.entries({
  '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2': 'inter.woff2',
  '@fontsource-variable/inter/LICENSE': 'Inter.txt',
  'lucide/LICENSE': 'Lucide.txt',
  '@xterm/xterm/css/xterm.css': 'term.css',
  '@xterm/xterm/lib/xterm.js': 'term.js',
  '@xterm/addon-fit/lib/addon-fit.js': 'fit.js',
  '@xterm/xterm/LICENSE': 'xterm.txt',
}))
  fs.copyFileSync(path.join(__dirname, '..', 'node_modules', source), path.join(output, file))
const library = require('lucide')
const icons = {}
for (const key of 'Command Search PanelsTopLeft MessagesSquare Brain Layers ChartNoAxesColumn Settings2 Ellipsis ChevronDown ChevronUp ChevronRight ChevronLeft ArrowLeft ArrowRight ArrowUp ArrowUpRight X Columns2 Columns3 Square SquareDashedBottom Plus CircleCheck Check CheckCheck Boxes PanelLeft Pin Inbox CircleDashed LoaderCircle Sparkles WandSparkles Bot GitBranch Folder FolderOpen FolderClosed FolderKanban Terminal SquareTerminal CodeXml FileCode2 FileJson FileText Braces Copy Clipboard CornerDownLeft ReceiptText Send SendHorizontal Link2 Share2 ArrowLeftRight ArrowDownLeft Forward Reply Pause Play SquareSplitHorizontal Maximize2 Minimize2 CircleStop OctagonPause Zap Clock3 Timer CircleHelp ShieldCheck Shield History CalendarDays BookOpen BookOpenText FileDown Laptop HardDrive Database Download LockKeyhole Monitor CloudOff Fingerprint CheckCircle2 Unplug Paperclip SlidersHorizontal Filter ListFilter ListChecks ListTodo CircleDot Circle PlusSquare ListTree MessageSquare MessagesSquare RefreshCw RotateCcw ArrowDown ArrowDownToLine MoreHorizontal MoveRight Waypoints Component Workflow ArrowRightLeft Mail MailOpen Focus Eye PanelRight ExternalLink BriefcaseBusiness Truck Package CheckSquare SquareCheck Settings Cpu Pencil MousePointer2 Split Aperture Layers3 Gauge ScanLine AtSign CirclePause CirclePlay ChevronsUpDown BetweenHorizontalStart WalletCards Box FolderGit2 Shapes Radio Activity LayoutGrid LibraryBig ArrowDownRight CornerDownRight Clock History PanelTop ScrollText GitCompareArrows Archive ArchiveRestore Trash2 BookOpenCheck FileArchive ChevronLast FolderInput CircleCheckBig EllipsisVertical PanelLeftClose ChevronsRight Search MessagesSquare PanelsTopLeft Terminal SquareTerminal ChartNoAxesColumn Settings2 ArrowLeft ArrowRight ArrowUpRight GitCompareArrows BookOpen Folder FolderOpen Plus FileDown Plug Pin PinOff ChevronDown ChevronRight Check MoreHorizontal Command Copy Inbox CheckCheck Send X Ellipsis MessageSquare RefreshCw Archive ArchiveRestore Trash2 Cpu CircleCheck Clock3 CircleAlert KeyRound Layers Zap FileText Filter SlidersHorizontal Database Import Download FolderPlus PanelLeft PanelRight PanelLeftClose SplitSquareHorizontal ChevronsUpDown CircleDot ArrowDownToLine Landmark ShieldCheck Sparkles History User RoundArrowRight CircleStop Columns2 NotebookPen Workflow Activity SquareArrowOutUpRight'.split(
  ' ',
)) {
  if (!library[key]) continue
  icons[key] = library[key]
    .map(
      ([tag, props]) =>
        '<' +
        tag +
        ' ' +
        Object.entries(props)
          .map(([k, v]) => k + '="' + v + '"')
          .join(' ') +
        '/>',
    )
    .join('')
}
fs.writeFileSync(path.join(output, 'icons.js'), 'window.glyphs=' + JSON.stringify(icons))
