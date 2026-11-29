
import { renderHook, act, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { useOfflineSync } from './useOfflineSync'
import { syncQueue } from '@/lib/syncQueue'

// Mock syncQueue singleton
vi.mock('@/lib/syncQueue', () => ({
  syncQueue: {
    processQueue: vi.fn().mockResolvedValue({ success: true, syncedCount: 0, failedCount: 0, errors: [] }),
    getPendingCount: vi.fn().mockResolvedValue(0),
  },
}))

// Mock useApi
const getApi = vi.fn()
vi.mock('./useApi', () => ({
  useApi: () => ({
    getApi,
  }),
}))

// Mock auth-context
const notifySessionExpiredMock = vi.fn()
let sessionExpired = false
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({
    sessionExpired,
    notifySessionExpired: notifySessionExpiredMock,
  }),
}))

const t = (key: string) => key === 'sync.conflictReloaded' ? 'Conflict reloaded' : key
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => ({ t }) }))

describe('useOfflineSync', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    sessionExpired = false
    vi.mocked(syncQueue.getPendingCount).mockResolvedValue(0)
    // Mock navigator.onLine setter
    Object.defineProperty(window.navigator, 'onLine', {
      writable: true,
      value: true,
    })
  })

  it('initializes as online', () => {
    const { result } = renderHook(() => useOfflineSync())
    expect(result.current.isOnline).toBe(true)
  })

  it.each([false, true])('drains pending changes online (after sign-in: %s)', async (signInAgain) => {
    sessionExpired = signInAgain
    vi.mocked(syncQueue.getPendingCount).mockResolvedValue(1)
    let finishSync!: () => void
    vi.mocked(syncQueue.processQueue).mockImplementationOnce(() => new Promise((resolve) => {
      finishSync = () => resolve({ success: true, syncedCount: 1, failedCount: 0, errors: [] })
    }))
    const { result, rerender } = renderHook(() => useOfflineSync())

    if (signInAgain) {
      await waitFor(() => expect(result.current.pendingChangesCount).toBe(1))
      expect(syncQueue.processQueue).not.toHaveBeenCalled()
      sessionExpired = false
      rerender()
    }

    await waitFor(() => expect(syncQueue.processQueue).toHaveBeenCalledTimes(1))
    expect(result.current.syncStatus).toBe('syncing')
    expect(result.current.pendingChangesCount).toBe(1)

    vi.mocked(syncQueue.getPendingCount).mockResolvedValue(0)
    await act(async () => finishSync())
    expect(result.current.pendingChangesCount).toBe(0)
    expect(result.current.syncStatus).toBe('idle')
  })

  it('updates state when going offline', () => {
    const { result } = renderHook(() => useOfflineSync())

    act(() => {
      // Simulate offline event
      Object.defineProperty(window.navigator, 'onLine', {
        writable: true,
        value: false,
      })
      window.dispatchEvent(new Event('offline'))
    })

    expect(result.current.isOnline).toBe(false)
  })

  it('attempts to process queue when coming online', async () => {
    renderHook(() => useOfflineSync())

    // Go offline first
    act(() => {
      Object.defineProperty(window.navigator, 'onLine', {
        writable: true,
        value: false,
      })
      window.dispatchEvent(new Event('offline'))
    })
    
    // Then come online
    act(() => {
      Object.defineProperty(window.navigator, 'onLine', {
        writable: true,
        value: true,
      })
      window.dispatchEvent(new Event('online'))
    })

    // WaitFor is needed because performSync is async inside the event handler
    await waitFor(() => {
        expect(syncQueue.processQueue).toHaveBeenCalled()
    })
  })

  it('surfaces conflict reload messages', async () => {
    vi.mocked(syncQueue.processQueue).mockResolvedValueOnce({
      success: false,
      syncedCount: 0,
      failedCount: 0,
      errors: [],
      errorCode: 'conflict',
      snapshot: {
        folders: [],
        notes: [],
        cursor: 'cursor-1',
        server_time: '2024-01-01T00:00:00.000Z',
      },
    })

    const { result } = renderHook(() => useOfflineSync())

    await act(async () => {
      await result.current.forceSync()
    })

    expect(result.current.syncStatus).toBe('error')
    expect(result.current.lastErrorMessage).toBe('Conflict reloaded')
  })

  it('calls the provided snapshot callback when sync returns a snapshot', async () => {
    const onSnapshotSynced = vi.fn()
    const snapshot = {
      folders: [],
      notes: [],
      cursor: 'cursor-1',
      server_time: '2024-01-01T00:00:00.000Z',
    }

    vi.mocked(syncQueue.processQueue).mockResolvedValueOnce({
      success: true,
      syncedCount: 1,
      failedCount: 0,
      errors: [],
      snapshot,
    })

    const { result } = renderHook(() => useOfflineSync({ onSnapshotSynced }))

    await act(async () => {
      await result.current.forceSync()
    })

    expect(syncQueue.processQueue).toHaveBeenCalledWith(undefined, {
      onSnapshotSynced,
    })
    expect(onSnapshotSynced).not.toHaveBeenCalled()
  })
})
