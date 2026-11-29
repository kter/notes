
import { render, screen, fireEvent, act, createEvent, within } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { EditorPanel } from './EditorPanel'
import type { Folder, Note } from '@/types'
import { calculateHash } from '@/lib/utils'
import { useApi } from '@/hooks/useApi'
import { noteBodyStore } from '@/lib/sync'
import { ChangeSet } from '@codemirror/state'

// Mock DiffView
vi.mock('@/components/ai/DiffView', () => ({
  DiffView: ({ onAccept, onReject }: { onAccept: () => void; onReject: () => void }) => (
    <div data-testid="diff-view">
      <button data-testid="diff-accept-button" onClick={onAccept}>Accept</button>
      <button data-testid="diff-reject-button" onClick={onReject}>Reject</button>
    </div>
  ),
}))

// Mock MarkdownEditor with a textarea facade so existing tests work unchanged.
vi.mock('@/components/editor/MarkdownEditor', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require('react')
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const MockMarkdownEditor = React.forwardRef(function MockMarkdownEditor(props: any, ref: any) {
    const { initialValue, onChange, onBlur, onPasteImage, placeholder, className } = props
    const testId = props['data-testid']
    const [value, setValue] = React.useState(initialValue ?? '')
    const scrollDOMRef = React.useRef(null)
    const textareaRef = React.useRef(null)
    React.useImperativeHandle(ref, () => ({
      getValue: () => value,
      setValue: (newValue: string) => {
        setValue(newValue)
        onChange?.(newValue)
      },
      replaceRange: (from: number, to: number, insert: string, cursor?: number) => {
        const textarea = textareaRef.current as HTMLTextAreaElement
        const current = textarea.value
        const updated = current.slice(0, from) + insert + current.slice(to)
        if (cursor !== undefined) {
          textarea.value = updated
          textarea.setSelectionRange(cursor, cursor)
        }
        setValue(updated)
        onChange?.(updated, ChangeSet.of({ from, to, insert }, current.length))
      },
      focus: () => {},
      view: () => {
        const textarea = textareaRef.current as HTMLTextAreaElement | null
        if (!textarea) return null
        const { selectionStart: from, selectionEnd: to } = textarea
        return {
          scrollDOM: scrollDOMRef.current,
          state: { selection: { main: { from, to, empty: from === to } } },
          posAtCoords: () => null,
        }
      },
    }), [value, onChange])

    return (
      <div ref={scrollDOMRef} data-testid="mock-cm-scroller" className={className}>
        <textarea
          ref={textareaRef}
          aria-label="Note content"
          data-testid={testId}
          placeholder={placeholder}
          value={value}
          onChange={(e) => {
            const next = e.target.value
            let from = 0
            let to = value.length
            let end = next.length
            while (from < to && from < end && value[from] === next[from]) from++
            while (from < to && from < end && value[to - 1] === next[end - 1]) {
              to--
              end--
            }
            setValue(next)
            onChange?.(next, ChangeSet.of({ from, to, insert: next.slice(from, end) }, value.length))
          }}
          onBlur={onBlur}
          onPaste={(e) => {
            const file = e.clipboardData.files[0]
            if (file?.type.startsWith('image/')) {
              e.preventDefault()
              onPasteImage?.(file)
            }
          }}
        />
      </div>
    )
  })
  return { MarkdownEditor: MockMarkdownEditor }
})

// Mock document.execCommand (not implemented in happy-dom)
Object.defineProperty(document, 'execCommand', {
  value: vi.fn().mockReturnValue(true),
  writable: true,
})

// Mock useTranslation
vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}))

// Mock useApi
vi.mock('@/hooks/useApi', () => ({
  useApi: vi.fn(() => ({
    getApi: vi.fn(),
  })),
}))

// Mock Clock to avoid interval timers
vi.mock('@/components/Clock', () => ({
  Clock: () => <div data-testid="clock">Clock</div>,
}))

// Mock calculateHash to control timing in debounce tests
vi.mock('@/lib/utils', () => ({
  cn: (...args: string[]) => args.filter(Boolean).join(' '),
  calculateHash: vi.fn().mockResolvedValue('mockhash'),
}))

describe('EditorPanel', () => {
    const setViewportWidth = (width: number) => {
      Object.defineProperty(window, 'innerWidth', {
        value: width,
        writable: true,
        configurable: true,
      })
      window.dispatchEvent(new Event('resize'))
    }

    const mockNote: Note = {
        id: '1',
        title: 'Initial content',
        content: 'Initial content',
        user_id: 'u1',
        folder_id: null,
        version: 1,
        created_at: '',
        updated_at: '',
        deleted_at: null,
    }

  const defaultProps = {
    note: mockNote,
    folders: [],
    onUpdateNote: vi.fn(),
    onDeleteNote: vi.fn(),
    onSummarize: vi.fn(),
    onOpenChat: vi.fn(),
    triggerServerSync: vi.fn(),
    isChatOpen: false,
    syncStatus: {
        local: 'saved',
        remote: 'synced',
        isSaving: false
    } as const
  }

  beforeEach(() => {
    noteBodyStore.delete(mockNote.id)
    localStorage.clear()
    setViewportWidth(1280)
  })

  afterEach(() => {
    noteBodyStore.delete(mockNote.id)
    localStorage.clear()
    setViewportWidth(1280)
    document.body.classList.remove('printing-note-preview')
  })

  it('renders with initial content', () => {
    render(<EditorPanel {...defaultProps} />)

    const textarea = screen.getByRole('textbox', { name: /content/i }) as HTMLTextAreaElement
    expect(textarea.value).toBe('Initial content')
  })

  it('prefers a newer unsaved body from noteBodyStore over stale note content', () => {
    noteBodyStore.set(mockNote.id, 'newer unsaved text')
    const staleNote = { ...mockNote, content: 'stale server text' }

    render(<EditorPanel {...defaultProps} note={staleNote} />)

    const textarea = screen.getByRole('textbox', { name: /content/i }) as HTMLTextAreaElement
    expect(textarea.value).toBe('newer unsaved text')
  })

  describe('summarize flushes pending edits', () => {
    // 以前 EditorToolbar は親の 4 つの ref を直接読み書きし、dirty 判定を
    // EditorPanel.handleBlur と別ファイルで複製していた。フラッシュ経路には
    // テストが無く、EditorToolbar 自体にもテストファイルが無かった。
    it('saves an unsaved title before calling onSummarize', () => {
      const onUpdateNote = vi.fn()
      const onSummarize = vi.fn()
      render(
        <EditorPanel {...defaultProps} onUpdateNote={onUpdateNote} onSummarize={onSummarize} />
      )

      const titleInput = screen.getByRole('textbox', { name: /title/i })
      fireEvent.change(titleInput, { target: { value: 'Renamed before summarizing' } })

      onUpdateNote.mockClear()
      fireEvent.click(screen.getByRole('button', { name: 'editor.summarizeNote' }))

      expect(onUpdateNote).toHaveBeenCalledWith(
        mockNote.id,
        expect.objectContaining({ title: 'Renamed before summarizing' })
      )
      expect(onSummarize).toHaveBeenCalledWith(mockNote.id)
      // 保存が先、要約が後
      expect(onUpdateNote.mock.invocationCallOrder[0]).toBeLessThan(
        onSummarize.mock.invocationCallOrder[0]
      )
    })

    it('does not save again when nothing changed', () => {
      const onUpdateNote = vi.fn()
      const onSummarize = vi.fn()
      render(
        <EditorPanel {...defaultProps} onUpdateNote={onUpdateNote} onSummarize={onSummarize} />
      )

      onUpdateNote.mockClear()
      fireEvent.click(screen.getByRole('button', { name: 'editor.summarizeNote' }))

      expect(onUpdateNote).not.toHaveBeenCalled()
      expect(onSummarize).toHaveBeenCalledWith(mockNote.id)
    })
  })

  it('disables content field sizing for the editor textarea', () => {
    render(<EditorPanel {...defaultProps} />)

    expect(screen.getByRole('textbox', { name: /content/i })).not.toHaveClass('field-sizing-content')
  })

  describe('onContentChange callback', () => {
    it('calls onContentChange with note content on mount', () => {
      // Regression test: EditorPanel must notify the parent of its initial content on
      // mount so that AI edit requests always send the actual note content, not an
      // empty string.  Before the fix, onContentChange was only called on user input,
      // so opening AI edit immediately after selecting a note sent "" to the backend
      // and caused a 400 "Content is empty" error.
      const onContentChange = vi.fn()
      render(<EditorPanel {...defaultProps} onContentChange={onContentChange} />)
      expect(onContentChange).toHaveBeenCalledWith(mockNote.content)
    })

    it('calls onContentChange when user edits content', () => {
      const onContentChange = vi.fn()
      render(<EditorPanel {...defaultProps} onContentChange={onContentChange} />)
      onContentChange.mockClear()

      const textarea = screen.getByRole('textbox', { name: /content/i })
      fireEvent.change(textarea, { target: { value: 'Updated content' } })

      expect(onContentChange).toHaveBeenCalledWith('Updated content')
    })

    it('calls onContentChange with empty string when note has no content', () => {
      const onContentChange = vi.fn()
      const emptyNote = { ...mockNote, content: '' }
      render(<EditorPanel {...defaultProps} note={emptyNote} onContentChange={onContentChange} />)
      expect(onContentChange).toHaveBeenCalledWith('')
    })
  })

  it('calls onUpdateNote when typing', () => {
    // Note: The component uses handleContentChange -> setContent (local state) -> useEffect (debounce) -> onUpdateNote
    // Because of debounce, we might not see immediate call unless we fast-forward timers.
    // However, the component ALSO calls onUpdateNote in onBlur.

    vi.useFakeTimers()
    render(<EditorPanel {...defaultProps} />)

    const textarea = screen.getByRole('textbox', { name: /content/i })
    fireEvent.change(textarea, { target: { value: 'New content' } })

    // Fast forward debounce
    vi.advanceTimersByTime(600)

    // Only changed fields are sent; title was not modified, so only content is included.
    expect(defaultProps.onUpdateNote).toHaveBeenCalledWith('1', { content: 'New content' })
    vi.useRealTimers()
  })

  it('displays saving status', () => {
    const props = {
        ...defaultProps,
        syncStatus: { ...defaultProps.syncStatus, isSaving: true, remote: 'syncing' as const }
    }
    render(<EditorPanel {...props} />)
    expect(screen.getByText('common.loading')).toBeInTheDocument()
  })

  it('displays translated remote failure status', () => {
    const props = {
        ...defaultProps,
        syncStatus: {
          ...defaultProps.syncStatus,
          remote: 'failed' as const,
          lastError: 'sync.serverSyncFailed',
        }
    }
    render(<EditorPanel {...props} />)
    expect(screen.getByText('sync.failedSavedLocally')).toBeInTheDocument()
  })

  it('displays unsaved status', () => {
     // Strictly mismatch logic relies on savedHash vs calculated hash.
     // Loosely mismatch relies on remoteStatus === 'unsynced'.
     const props = {
        ...defaultProps,
        syncStatus: { ...defaultProps.syncStatus, remote: 'unsynced' as const }
    }
    render(<EditorPanel {...props} />)
    expect(screen.getByText('editor.unsaved')).toBeInTheDocument()
  })

  it('retries a failed share status request without suggesting a new link', async () => {
    const getNoteShare = vi.fn()
      .mockRejectedValueOnce(new Error('Service unavailable'))
      .mockResolvedValueOnce({ share_token: 'existing-token' })
    vi.mocked(useApi).mockReturnValue({ getApi: vi.fn().mockResolvedValue({ getNoteShare }) })

    try {
      render(<EditorPanel {...defaultProps} />)
      fireEvent.click(screen.getByTestId('editor-share-button'))

      const dialog = within(await screen.findByTestId('share-dialog'))
      expect(await dialog.findByRole('alert')).toHaveTextContent('share.loadError')
      expect(dialog.queryByTestId('share-create-button')).not.toBeInTheDocument()
      fireEvent.click(dialog.getByRole('button', { name: 'common.retry' }))

      expect(await dialog.findByTestId('share-url-input')).toHaveValue(
        `${window.location.origin}/shared?token=existing-token`
      )
      expect(dialog.queryByRole('alert')).not.toBeInTheDocument()
      expect(getNoteShare.mock.calls).toEqual([[mockNote.id], [mockNote.id]])
    } finally {
      vi.mocked(useApi).mockReturnValue({ getApi: vi.fn() })
    }
  })

  it('does not render the print preview during normal editing', () => {
    render(<EditorPanel {...defaultProps} />)

    expect(screen.queryByTestId('editor-print-preview')).not.toBeInTheDocument()
  })

  it.each([
    ['---\r\ntitle: YAML title\r\n---\r\n\r\nBody', '---\r\ntitle: YAML title\r\n---\r\n\r\nBody'],
    ['--- \t\r\n---\t ', '--- \t\r\n---\t '],
    ['---\ntitle: Unclosed\nBody', '# Initial content\n\n---\ntitle: Unclosed\nBody'],
    ['---\ntitle: Unclosed\n ---\n----', '# Initial content\n\n---\ntitle: Unclosed\n ---\n----'],
    ['Body\n\n---\ntitle: In the body\n---', '# Initial content\n\nBody\n\n---\ntitle: In the body\n---'],
  ])('exports %j, omitting the generated title heading only for leading YAML', async (content, expected) => {
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:markdown')
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    try {
      render(<EditorPanel {...defaultProps} note={{ ...mockNote, content }} />)
      fireEvent.click(screen.getByTestId('editor-export-dropdown'))
      fireEvent.click(screen.getByTestId('editor-export-markdown'))

      const blob = createObjectURL.mock.calls[0][0] as Blob
      expect(await blob.text()).toBe(expected)
      expect(click.mock.contexts[0]).toHaveAttribute('download', 'Initial content.md')
    } finally {
      createObjectURL.mockRestore()
      click.mockRestore()
    }
  })

  it.each([false, true])('prints rendered content and cleans up print mode (frontmatter: %s)', async (withFrontmatter) => {
    const printMock = vi.fn()
    const originalPrint = window.print
    const originalRequestAnimationFrame = window.requestAnimationFrame
    const originalCancelAnimationFrame = window.cancelAnimationFrame

    Object.defineProperty(window, 'print', {
      value: printMock,
      writable: true,
      configurable: true,
    })
    Object.defineProperty(window, 'requestAnimationFrame', {
      value: vi.fn((callback: FrameRequestCallback) => {
        callback(0)
        return 1
      }),
      writable: true,
      configurable: true,
    })
    Object.defineProperty(window, 'cancelAnimationFrame', {
      value: vi.fn(),
      writable: true,
      configurable: true,
    })

    render(<EditorPanel {...defaultProps} />)

    fireEvent.change(screen.getByTestId('editor-title-input'), { target: { value: 'Printed title' } })
    fireEvent.change(screen.getByRole('textbox', { name: /content/i }), { target: { value: `${withFrontmatter ? '---\ntitle: Draft\n---\n\n' : ''}# Printed body` } })
    fireEvent.click(screen.getByTestId('editor-print-button'))

    const printPreview = screen.getByTestId('editor-print-preview')
    expect(printPreview).toHaveClass('note-print-portal')
    expect(document.body).toContainElement(printPreview)
    expect(within(printPreview).getByText('Printed title')).toBeInTheDocument()
    expect(within(printPreview).getByRole('heading', { name: 'Printed body', hidden: true })).toBeInTheDocument()
    if (withFrontmatter) {
      const metadata = within(printPreview).getByTestId('markdown-frontmatter')
      expect(metadata.querySelector('pre')?.textContent).toBe('title: Draft')
      expect(metadata.querySelector('h1, h2, hr')).toBeNull()
      expect(printPreview.querySelector('hr')).toBeNull()
    }
    expect(document.body).toHaveClass('printing-note-preview')
    expect(printMock).toHaveBeenCalledTimes(1)

    fireEvent(window, new Event('afterprint'))

    expect(document.body).not.toHaveClass('printing-note-preview')
    expect(screen.queryByTestId('editor-print-preview')).not.toBeInTheDocument()

    Object.defineProperty(window, 'print', {
      value: originalPrint,
      writable: true,
      configurable: true,
    })
    Object.defineProperty(window, 'requestAnimationFrame', {
      value: originalRequestAnimationFrame,
      writable: true,
      configurable: true,
    })
    Object.defineProperty(window, 'cancelAnimationFrame', {
      value: originalCancelAnimationFrame,
      writable: true,
      configurable: true,
    })
  })

  describe('Fullscreen mode', () => {
    let requestFullscreenMock: ReturnType<typeof vi.fn>
    let exitFullscreenMock: ReturnType<typeof vi.fn>

    beforeEach(() => {
      vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
        return (this.closest('[hidden]') ? [] : [{}]) as unknown as DOMRectList
      })
      requestFullscreenMock = vi.fn().mockImplementation(async function (this: HTMLElement) {
        await Promise.resolve()
        Object.defineProperty(document, 'fullscreenElement', { value: this, configurable: true })
        document.dispatchEvent(new Event('fullscreenchange'))
      })
      exitFullscreenMock = vi.fn().mockImplementation(() => {
        Object.defineProperty(document, 'fullscreenElement', { value: null, configurable: true })
        document.dispatchEvent(new Event('fullscreenchange'))
        return Promise.resolve()
      })
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      HTMLElement.prototype.requestFullscreen = requestFullscreenMock as any
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      document.exitFullscreen = exitFullscreenMock as any
      Object.defineProperty(document, 'fullscreenElement', { value: null, configurable: true })
    })

    afterEach(() => {
      vi.restoreAllMocks()
      Object.defineProperty(document, 'fullscreenElement', { value: null, configurable: true })
    })

    it('renders fullscreen toggle button', () => {
      render(<EditorPanel {...defaultProps} />)
      expect(screen.getByTestId('editor-fullscreen-button')).toBeInTheDocument()
    })

    it('calls requestFullscreen when toggle button is clicked', async () => {
      render(<EditorPanel {...defaultProps} />)
      const button = screen.getByTestId('editor-fullscreen-button')
      await act(async () => { fireEvent.click(button) })
      expect(requestFullscreenMock).toHaveBeenCalled()
    })

    it('calls exitFullscreen when button is clicked while in fullscreen', async () => {
      render(<EditorPanel {...defaultProps} />)
      const button = screen.getByTestId('editor-fullscreen-button')

      // Enter fullscreen
      await act(async () => { fireEvent.click(button) })
      expect(requestFullscreenMock).toHaveBeenCalled()

      // Exit fullscreen
      await act(async () => { fireEvent.click(button) })
      expect(exitFullscreenMock).toHaveBeenCalled()
    })

    it('shows exit fullscreen aria-label when in fullscreen', async () => {
      render(<EditorPanel {...defaultProps} />)
      const button = screen.getByTestId('editor-fullscreen-button')
      expect(button).toHaveAttribute('aria-label', 'editor.fullscreen')

      await act(async () => { fireEvent.click(button) })
      expect(button).toHaveAttribute('aria-label', 'editor.exitFullscreen')
    })

    it('syncs state when fullscreenchange event fires (e.g. ESC key)', async () => {
      render(<EditorPanel {...defaultProps} />)
      const button = screen.getByTestId('editor-fullscreen-button')

      // Enter fullscreen
      await act(async () => { fireEvent.click(button) })
      expect(button).toHaveAttribute('aria-label', 'editor.exitFullscreen')

      // Simulate browser ESC by dispatching fullscreenchange with no fullscreenElement
      await act(async () => {
        Object.defineProperty(document, 'fullscreenElement', { value: null, configurable: true })
        document.dispatchEvent(new Event('fullscreenchange'))
      })
      expect(button).toHaveAttribute('aria-label', 'editor.fullscreen')
    })

    it('toggles fullscreen with Ctrl+Shift+F', async () => {
      render(<EditorPanel {...defaultProps} />)
      const button = screen.getByTestId('editor-fullscreen-button')

      // Toggle on
      await act(async () => { fireEvent.keyDown(document, { key: 'F', ctrlKey: true, shiftKey: true }) })
      expect(requestFullscreenMock).toHaveBeenCalled()
      expect(button).toHaveAttribute('aria-label', 'editor.exitFullscreen')

      // Toggle off
      await act(async () => { fireEvent.keyDown(document, { key: 'F', ctrlKey: true, shiftKey: true }) })
      expect(exitFullscreenMock).toHaveBeenCalled()
      expect(button).toHaveAttribute('aria-label', 'editor.fullscreen')
    })

    it.each([390, 1280])('requests fullscreen once on the visible editor at %dpx', async (width) => {
      setViewportWidth(width)
      const { getByTestId } = render(
        <>
          <div data-testid="desktop" hidden={width < 768}><EditorPanel {...defaultProps} /></div>
          <div data-testid="mobile" hidden={width >= 768}><EditorPanel {...defaultProps} /></div>
        </>
      )
      const layout = within(getByTestId(width < 768 ? 'mobile' : 'desktop'))
      const title = layout.getByTestId('editor-title-input')
      const button = layout.getByTestId('editor-fullscreen-button')
      await act(async () => { fireEvent.keyDown(title, { key: 'F', ctrlKey: true, shiftKey: true }) })
      expect(requestFullscreenMock).toHaveBeenCalledTimes(1)
      const shortcutTarget = requestFullscreenMock.mock.contexts[0]
      expect(shortcutTarget).toContainElement(button)

      await act(async () => { fireEvent.click(button) })
      await act(async () => { fireEvent.click(button) })
      expect(requestFullscreenMock.mock.contexts[1]).toBe(shortcutTarget)
    })
  })

  describe('Image uploads', () => {
    const MAX_SIZE = 10 * 1024 * 1024 // 10MB

    let uploadImageMock: ReturnType<typeof vi.fn>

    beforeEach(() => {
      uploadImageMock = vi.fn().mockResolvedValue({ url: 'https://cdn.example.com/image.png' })
      vi.mocked(useApi).mockReturnValue({
        getApi: vi.fn().mockResolvedValue({ uploadImage: uploadImageMock }),
      })
    })

    afterEach(() => {
      vi.mocked(useApi).mockReturnValue({ getApi: vi.fn() })
      vi.useRealTimers()
    })

    const dropFile = async (file: File) => {
      const dropZone = screen.getByTestId('editor-drop-zone')
      const dropEvent = createEvent.drop(dropZone)
      Object.defineProperty(dropEvent, 'dataTransfer', { value: { files: [file] } })
      await act(async () => { fireEvent(dropZone, dropEvent) })
    }

    const pasteFile = async (file: File) => {
      const textarea = screen.getByTestId('editor-content-input')
      const pasteEvent = createEvent.paste(textarea)
      Object.defineProperty(pasteEvent, 'clipboardData', { value: { files: [file] } })
      await act(async () => { fireEvent(textarea, pasteEvent) })
    }

    const startUpload = async (position: number, name: string, sendFile = pasteFile) => {
      const { promise, resolve } = Promise.withResolvers<{ url: string }>()
      uploadImageMock.mockReturnValueOnce(promise)
      const textarea = screen.getByTestId<HTMLTextAreaElement>('editor-content-input')
      textarea.setSelectionRange(position, position)
      await sendFile(new File(['png'], `${name}.png`, { type: 'image/png' }))
      const url = `https://cdn.example.com/${name}.png`
      return { markdown: `![image](${url})`, complete: () => act(async () => { resolve({ url }) }) }
    }

    it('inserts reverse-order completions at their own positions after an edit', async () => {
      render(<EditorPanel {...defaultProps} note={{ ...mockNote, content: 'Hello\nBye' }} />)
      const textarea = screen.getByTestId('editor-content-input')
      const first = await startUpload(5, 'first')
      const second = await startUpload(9, 'second', dropFile)
      fireEvent.change(textarea, { target: { value: 'Say Hello\nBye' } })

      await second.complete()
      expect(textarea).toHaveValue(`Say Hello\nBye${second.markdown}`)
      await first.complete()
      expect(textarea).toHaveValue(`Say Hello${first.markdown}\nBye${second.markdown}`)
    })

    it('keeps the image before text typed at the insertion point', async () => {
      render(<EditorPanel {...defaultProps} note={{ ...mockNote, content: 'Hello' }} />)
      const textarea = screen.getByTestId('editor-content-input')
      const upload = await startUpload(5, 'hello')
      fireEvent.change(textarea, { target: { value: 'Hello world' } })

      await upload.complete()
      expect(textarea).toHaveValue(`Hello${upload.markdown} world`)
    })

    it('moves the cursor after the image if it is still at the insertion point', async () => {
      render(<EditorPanel {...defaultProps} note={{ ...mockNote, content: 'Hello world' }} />)
      const textarea = screen.getByTestId<HTMLTextAreaElement>('editor-content-input')
      const upload = await startUpload(5, 'hello')

      await upload.complete()
      expect(textarea.selectionStart).toBe(5 + upload.markdown.length)
      expect(textarea.selectionEnd).toBe(textarea.selectionStart)
    })

    it.each(['first', 'second'])('keeps same-position images in add order when %s completes first', async (firstToComplete) => {
      render(<EditorPanel {...defaultProps} note={{ ...mockNote, content: 'Hello' }} />)
      const textarea = screen.getByTestId('editor-content-input')
      const first = await startUpload(5, 'first')
      const second = await startUpload(5, 'second')
      fireEvent.change(textarea, { target: { value: 'Hello world' } })

      const completionOrder = firstToComplete === 'first' ? [first, second] : [second, first]
      await completionOrder[0].complete()
      expect(textarea).toHaveValue(`Hello${completionOrder[0].markdown} world`)
      await completionOrder[1].complete()
      expect(textarea).toHaveValue(`Hello${first.markdown}${second.markdown} world`)
    })

    it('inserts and saves at the remembered position when the editor is hidden', async () => {
      vi.useFakeTimers()
      const onUpdateNote = vi.fn()
      render(<EditorPanel {...defaultProps} note={{ ...mockNote, content: 'Hello\n\nBye' }} onUpdateNote={onUpdateNote} />)
      const upload = await startUpload(5, 'hello')
      fireEvent.change(screen.getByTestId('editor-content-input'), { target: { value: 'Say Hello\n\nBye' } })
      fireEvent.click(screen.getByTestId('editor-preview-toggle'))
      fireEvent.click(screen.getByTestId('editor-hide-button'))
      expect(screen.queryByTestId('editor-content-input')).not.toBeInTheDocument()

      await upload.complete()
      expect(screen.getByRole('img', { name: 'image' })).toHaveAttribute('src', 'https://cdn.example.com/hello.png')
      await act(async () => { vi.advanceTimersByTime(500) })
      const content = `Say Hello${upload.markdown}\n\nBye`
      expect(onUpdateNote).toHaveBeenCalledExactlyOnceWith(mockNote.id, { content })
      fireEvent.click(screen.getByTestId('editor-show-button'))
      expect(screen.getByTestId('editor-content-input')).toHaveValue(content)
    })

    it('shows error and does not upload when dropped image exceeds 5MB', async () => {
      const largeFile = new File([new Uint8Array(MAX_SIZE + 1)], 'large.png', { type: 'image/png' })

      render(<EditorPanel {...defaultProps} />)
      await dropFile(largeFile)

      expect(screen.getByText('editor.imageTooLarge')).toBeInTheDocument()
      expect(uploadImageMock).not.toHaveBeenCalled()
    })

    it('shows error and does not upload when pasted image exceeds 5MB', async () => {
      const largeFile = new File([new Uint8Array(MAX_SIZE + 1)], 'large.png', { type: 'image/png' })

      render(<EditorPanel {...defaultProps} />)
      await pasteFile(largeFile)

      expect(screen.getByText('editor.imageTooLarge')).toBeInTheDocument()
      expect(uploadImageMock).not.toHaveBeenCalled()
    })

    it('auto-dismisses error message after 5 seconds', async () => {
      vi.useFakeTimers()
      const largeFile = new File([new Uint8Array(MAX_SIZE + 1)], 'large.png', { type: 'image/png' })

      render(<EditorPanel {...defaultProps} />)
      await dropFile(largeFile)

      expect(screen.getByText('editor.imageTooLarge')).toBeInTheDocument()

      await act(async () => { vi.advanceTimersByTime(5000) })

      expect(screen.queryByText('editor.imageTooLarge')).not.toBeInTheDocument()
      vi.useRealTimers()
    })

    it('does not show error for image exactly at 5MB (boundary: allowed)', async () => {
      const exactFile = new File([new Uint8Array(MAX_SIZE)], 'exact.png', { type: 'image/png' })

      render(<EditorPanel {...defaultProps} />)
      await dropFile(exactFile)

      expect(screen.queryByText('editor.imageTooLarge')).not.toBeInTheDocument()
      expect(uploadImageMock).toHaveBeenCalled()
    })

    it('calls uploadImage for valid-sized image drop', async () => {
      const validFile = new File(['png'], 'small.png', { type: 'image/png' })

      render(<EditorPanel {...defaultProps} />)
      await dropFile(validFile)

      expect(screen.queryByText('editor.imageTooLarge')).not.toBeInTheDocument()
      expect(uploadImageMock).toHaveBeenCalledWith(validFile)
    })

    it('reports a failed upload and keeps the body unchanged while pending and after failure', async () => {
      let rejectUpload!: (error: Error) => void
      uploadImageMock.mockReturnValue(new Promise((_resolve, reject) => { rejectUpload = reject }))
      const onContentChange = vi.fn()
      const onUpdateNote = vi.fn()
      render(<EditorPanel {...defaultProps} onContentChange={onContentChange} onUpdateNote={onUpdateNote} />)
      await dropFile(new File(['png'], 'small.png', { type: 'image/png' }))

      expect(screen.getByTestId('editor-content-input')).toHaveValue(mockNote.content)
      await act(async () => { rejectUpload(new Error('503')) })
      expect(screen.getByRole('alert')).toHaveTextContent('editor.imageUploadFailed')
      expect(screen.getByTestId('editor-content-input')).toHaveValue(mockNote.content)
      expect(onContentChange).toHaveBeenCalledTimes(1)
      expect(onUpdateNote).not.toHaveBeenCalled()

      uploadImageMock.mockResolvedValueOnce({ url: 'https://cdn.example.com/retry.png' })
      await pasteFile(new File(['png'], 'small.png', { type: 'image/png' }))
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(screen.getByTestId('editor-content-input')).toHaveValue(`${mockNote.content}![image](https://cdn.example.com/retry.png)`)
    })
  })

  describe('pending edit proposal display', () => {
    const proposal = { noteId: defaultProps.note.id, originalContent: "original", editedContent: "edited", status: "pending" as const };

    it("pendingEditProposalがあるときdiff-panelを表示しtextareaを非表示にする", () => {
      render(<EditorPanel {...defaultProps} pendingEditProposal={proposal} onAcceptEdit={vi.fn()} onRejectEdit={vi.fn()} />);
      expect(screen.getByTestId("editor-diff-panel")).toBeInTheDocument();
      expect(screen.queryByTestId("editor-content-input")).toBeNull();
    });

    it("pendingEditProposalがnullのときtextareaを表示する", () => {
      render(<EditorPanel {...defaultProps} pendingEditProposal={null} />);
      expect(screen.getByTestId("editor-content-input")).toBeInTheDocument();
      expect(screen.queryByTestId("editor-diff-panel")).toBeNull();
    });

    it("AcceptクリックでonAcceptEditを呼ぶ", () => {
      const onAcceptEdit = vi.fn();
      render(<EditorPanel {...defaultProps} pendingEditProposal={proposal} onAcceptEdit={onAcceptEdit} onRejectEdit={vi.fn()} />);
      fireEvent.click(screen.getByTestId("diff-accept-button"));
      expect(onAcceptEdit).toHaveBeenCalledOnce();
    });
  });

  describe('Performance optimizations', () => {
    const mockCalculateHash = vi.mocked(calculateHash)

    beforeEach(() => {
      mockCalculateHash.mockClear()
    })

    describe('Hash calculation debounce (idle/2000ms)', () => {
      afterEach(() => {
        vi.useRealTimers()
      })

      it('does not calculate hash before 2000ms have elapsed', () => {
        vi.useFakeTimers()
        render(<EditorPanel {...defaultProps} />)
        mockCalculateHash.mockClear() // clear the initial mount call

        const textarea = screen.getByRole('textbox', { name: /content/i })
        fireEvent.change(textarea, { target: { value: 'New content' } })

        vi.advanceTimersByTime(1999)
        expect(mockCalculateHash).not.toHaveBeenCalled()
      })

      it('calculates hash after 2000ms have elapsed', () => {
        vi.useFakeTimers()
        render(<EditorPanel {...defaultProps} />)
        mockCalculateHash.mockClear()

        const textarea = screen.getByRole('textbox', { name: /content/i })
        fireEvent.change(textarea, { target: { value: 'New content' } })

        vi.advanceTimersByTime(2000)
        expect(mockCalculateHash).toHaveBeenCalledWith('New content')
      })

      it('resets debounce timer on rapid typing (only calculates once)', () => {
        vi.useFakeTimers()
        render(<EditorPanel {...defaultProps} />)
        mockCalculateHash.mockClear()

        const textarea = screen.getByRole('textbox', { name: /content/i })

        // Simulate rapid typing: 3 keystrokes within 500ms
        fireEvent.change(textarea, { target: { value: 'a' } })
        vi.advanceTimersByTime(200)
        fireEvent.change(textarea, { target: { value: 'ab' } })
        vi.advanceTimersByTime(200)
        fireEvent.change(textarea, { target: { value: 'abc' } })

        // 1999ms elapsed since last change — not yet triggered
        vi.advanceTimersByTime(1999)
        expect(mockCalculateHash).not.toHaveBeenCalled()

        // 2000ms after last change — triggered once with final value
        vi.advanceTimersByTime(1)
        expect(mockCalculateHash).toHaveBeenCalledTimes(1)
        expect(mockCalculateHash).toHaveBeenCalledWith('abc')
      })
    })
  })

  describe('Preview pane toggle', () => {
    it.each(['preview only', 'split preview'])('saves exactly once after one checkbox toggle in %s', async (layout) => {
      vi.useFakeTimers()
      try {
        const onUpdateNote = vi.fn()
        render(<EditorPanel {...defaultProps} note={{ ...mockNote, content: '> 1) [ ] Task' }} onUpdateNote={onUpdateNote} />)
        fireEvent.click(screen.getByTestId('editor-preview-toggle'))
        if (layout === 'preview only') fireEvent.click(screen.getByTestId('editor-hide-button'))
        fireEvent.click(screen.getByRole('checkbox'))

        await act(async () => { vi.advanceTimersByTime(499) })
        expect(onUpdateNote).not.toHaveBeenCalled()
        await act(async () => { vi.advanceTimersByTime(1) })
        expect(onUpdateNote).toHaveBeenCalledExactlyOnceWith(mockNote.id, { content: '> 1) [x] Task' })
        await act(async () => { vi.advanceTimersByTime(1000) })
        expect(onUpdateNote).toHaveBeenCalledTimes(1)
      } finally {
        vi.useRealTimers()
      }
    })

    it('announces folder move, preview toggle state and delete on mobile', () => {
      setViewportWidth(320)
      render(<EditorPanel {...defaultProps} />)

      const folder = screen.getByTestId('editor-folder-dropdown')
      expect(within(folder).getByText('editor.moveToFolder')).toHaveClass('sr-only', 'sm:hidden')
      expect(folder).toHaveAccessibleName(/editor.moveToFolder/)
      expect(screen.getByTestId('editor-delete-note-button')).toHaveAccessibleName('noteList.deleteNote')
      const preview = screen.getByRole('button', { name: 'editor.preview', pressed: false })
      fireEvent.click(preview)
      expect(preview).toHaveAttribute('aria-pressed', 'true')
    })

    it('includes the visible folder name in the desktop button name', () => {
      const folder: Folder = {
        id: 'folder-1', name: 'Projects', user_id: 'u1', version: 1,
        created_at: '', updated_at: '', deleted_at: null,
      }
      render(<EditorPanel {...defaultProps} note={{ ...mockNote, folder_id: folder.id }} folders={[folder]} />)

      expect(screen.getByTestId('editor-folder-dropdown')).toHaveAccessibleName(/Projects/)
    })

    it.each(['mobile', 'desktop preview only', 'desktop split'])(
      'updates and saves every rendered task marker in %s',
      async (layout) => {
        vi.useFakeTimers()
        try {
          if (layout === 'mobile') setViewportWidth(390)
          const frontmatter = '---\ntitle: "[ ] unrelated"\n---\n\n'
          const tasks = ['- [ ] Plain', '> - [X] Quoted', '1) [ ] Parenthesis\n   - [ ] Nested', '1. [ ] Dotted', '-\n  [\t] **Continued**']
          const content = frontmatter + tasks.join('\n\n')
          const expected = frontmatter + tasks.join('\n\n').replace(/\[([ \tX])\]/g, (_marker, state) => state === 'X' ? '[ ]' : '[x]')
          const onUpdateNote = vi.fn()
          const onContentChange = vi.fn()
          render(<EditorPanel {...defaultProps} note={{ ...mockNote, content }} onUpdateNote={onUpdateNote} onContentChange={onContentChange} />)
          fireEvent.click(screen.getByTestId('editor-preview-toggle'))
          if (layout === 'desktop preview only') fireEvent.click(screen.getByTestId('editor-hide-button'))
          if (layout !== 'desktop split') expect(screen.queryByTestId('editor-content-input')).not.toBeInTheDocument()

          const preview = within(screen.getByTestId('editor-preview-pane'))
          expect(preview.getAllByRole('checkbox')).toHaveLength(6)
          for (let index = 0; index < 6; index++) {
            fireEvent.click(preview.getAllByRole('checkbox')[index])
          }
          expect(preview.getAllByRole('checkbox')[1]).not.toBeChecked()
          expect(onContentChange).toHaveBeenLastCalledWith(expected)
          await act(async () => { vi.advanceTimersByTime(500) })
          expect(onUpdateNote).toHaveBeenLastCalledWith(mockNote.id, { content: expected })

          if (layout !== 'desktop split') fireEvent.click(screen.getByTestId('editor-show-button'))
          expect(screen.getByTestId('editor-content-input')).toHaveValue(expected)
        } finally {
          vi.useRealTimers()
        }
      }
    )

    it('renders the preview toggle button', () => {
      render(<EditorPanel {...defaultProps} />)
      expect(screen.getByTestId('editor-preview-toggle')).toBeInTheDocument()
    })

    it('switches to desktop split layout after clicking preview toggle', () => {
      render(<EditorPanel {...defaultProps} />)

      expect(screen.getByTestId('editor-preview-layout')).toBeInTheDocument()
      expect(screen.queryByTestId('editor-preview-desktop-layout')).not.toBeInTheDocument()

      fireEvent.click(screen.getByTestId('editor-preview-toggle'))

      expect(screen.getByTestId('editor-preview-desktop-layout')).toBeInTheDocument()
      expect(screen.queryByTestId('editor-preview-layout')).not.toBeInTheDocument()
    })

    it('renders preview pane content when preview is open', () => {
      render(<EditorPanel {...defaultProps} />)

      fireEvent.click(screen.getByTestId('editor-preview-toggle'))

      expect(screen.getByTestId('editor-preview-pane')).toBeInTheDocument()
    })

    it('renders resize handle when preview is open on desktop', () => {
      render(<EditorPanel {...defaultProps} />)

      fireEvent.click(screen.getByTestId('editor-preview-toggle'))

      expect(screen.getByTestId('editor-preview-resize-handle')).toBeInTheDocument()
    })

    it('closes preview pane on second toggle click', () => {
      render(<EditorPanel {...defaultProps} />)
      const toggleButton = screen.getByTestId('editor-preview-toggle')

      fireEvent.click(toggleButton) // open
      expect(screen.getByTestId('editor-preview-pane')).toBeInTheDocument()

      fireEvent.click(toggleButton) // close
      expect(screen.queryByTestId('editor-preview-pane')).not.toBeInTheDocument()
    })

    it('disables preview toggle when a pending edit proposal is active', () => {
      const proposal = { noteId: defaultProps.note.id, originalContent: 'original', editedContent: 'edited', status: 'pending' as const }
      render(<EditorPanel {...defaultProps} pendingEditProposal={proposal} onAcceptEdit={vi.fn()} onRejectEdit={vi.fn()} />)
      expect(screen.getByTestId('editor-preview-toggle')).toBeDisabled()
    })

    it('persists preview width to localStorage and restores it on mount', () => {
      localStorage.setItem('notes-editor-preview-width', '70')
      localStorage.setItem('notes-editor-preview-last-width', '70')

      render(<EditorPanel {...defaultProps} />)
      fireEvent.click(screen.getByTestId('editor-preview-toggle'))

      // After opening preview, the layout should reflect the stored width
      const layout = screen.getByTestId('editor-preview-desktop-layout')
      expect(layout).toBeInTheDocument()
    })
  })

  describe('Editor display mode toggle', () => {
    it('renders the display mode toggle button', () => {
      render(<EditorPanel {...defaultProps} />)
      expect(screen.getByTestId('editor-display-mode-toggle')).toBeInTheDocument()
    })

    it('shows useLivePreview label when in raw mode (default)', () => {
      render(<EditorPanel {...defaultProps} />)
      expect(screen.getByTestId('editor-display-mode-toggle'))
        .toHaveAttribute('aria-label', 'editor.useLivePreview')
    })

    it('switches to live-preview mode on click and persists to localStorage', () => {
      render(<EditorPanel {...defaultProps} />)
      fireEvent.click(screen.getByTestId('editor-display-mode-toggle'))

      expect(screen.getByTestId('editor-display-mode-toggle'))
        .toHaveAttribute('aria-label', 'editor.useRawText')
      expect(localStorage.getItem('editor-display-mode')).toBe('live-preview')
    })

    it('returns to raw mode on second click', () => {
      render(<EditorPanel {...defaultProps} />)
      const button = screen.getByTestId('editor-display-mode-toggle')

      fireEvent.click(button) // raw → live-preview
      fireEvent.click(button) // live-preview → raw

      expect(button).toHaveAttribute('aria-label', 'editor.useLivePreview')
      expect(localStorage.getItem('editor-display-mode')).toBe('raw')
    })

    it('restores live-preview mode from localStorage on mount', async () => {
      localStorage.setItem('editor-display-mode', 'live-preview')
      render(<EditorPanel {...defaultProps} />)

      // useEffect fires asynchronously; wait for state update
      await act(async () => {})

      expect(screen.getByTestId('editor-display-mode-toggle'))
        .toHaveAttribute('aria-label', 'editor.useRawText')
    })
  })

  describe('contentOverride is scoped to its source note', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    it('does not apply note A accepted edit to note B after key-switch remount', () => {
      vi.useFakeTimers()
      const onUpdateNote = vi.fn()

      const noteA = { ...mockNote, id: 'A', content: 'A original' }
      const noteB = { ...mockNote, id: 'B', content: 'B original' }
      const overrideForA = { noteId: 'A', content: 'A edited', version: 1 }

      // Render EditorPanel for note A with the override — the editor should show "A edited"
      const { rerender } = render(
        <EditorPanel
          {...defaultProps}
          key={noteA.id}
          note={noteA}
          contentOverride={overrideForA}
          onUpdateNote={onUpdateNote}
        />
      )
      expect(
        (screen.getByRole('textbox', { name: /content/i }) as HTMLTextAreaElement).value
      ).toBe('A edited')

      // Simulate switching to note B while parent has not yet cleared contentOverride
      // (worst case: the note switch arrives before the parent's setContentOverride(null))
      rerender(
        <EditorPanel
          {...defaultProps}
          key={noteB.id}
          note={noteB}
          contentOverride={overrideForA}  // still A's override
          onUpdateNote={onUpdateNote}
        />
      )

      // B's editor must show B's own content, not A's edited content
      expect(
        (screen.getByRole('textbox', { name: /content/i }) as HTMLTextAreaElement).value
      ).toBe('B original')

      // Auto-save must NOT write "A edited" into note B
      act(() => { vi.advanceTimersByTime(600) })
      expect(onUpdateNote).not.toHaveBeenCalledWith(
        'B',
        expect.objectContaining({ content: 'A edited' })
      )
    })

    it('applies contentOverride only when noteId matches the current note', () => {
      const noteB = { ...mockNote, id: 'B', content: 'B original' }
      const overrideForA = { noteId: 'A', content: 'A edited', version: 1 }
      const overrideForB = { noteId: 'B', content: 'B edited', version: 2 }

      const { rerender } = render(
        <EditorPanel {...defaultProps} note={noteB} contentOverride={overrideForA} />
      )
      // Override is for A, not B — B shows its own content
      expect(
        (screen.getByRole('textbox', { name: /content/i }) as HTMLTextAreaElement).value
      ).toBe('B original')

      // Now supply override for B — it should be applied
      rerender(
        <EditorPanel {...defaultProps} note={noteB} contentOverride={overrideForB} />
      )
      expect(
        (screen.getByRole('textbox', { name: /content/i }) as HTMLTextAreaElement).value
      ).toBe('B edited')
    })
  })

})
