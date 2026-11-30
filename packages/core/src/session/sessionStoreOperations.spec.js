import {
  createLock,
  LOCK_RETRY_DELAY,
  processSessionStoreOperations
} from './sessionStoreOperations'
import { getExpiredSessionState } from './sessionState'

describe('sessionStoreOperations', () => {
  const now = new Date('2024-01-01T00:00:00.000Z')

  beforeEach(() => {
    jasmine.clock().install()
    jasmine.clock().mockDate(now)
  })

  afterEach(() => {
    jasmine.clock().uninstall()
  })

  it('should persist processed sessions when locking is disabled', () => {
    const persistedSessions = []
    const after = jasmine.createSpy('after')
    const sessionStoreStrategy = {
      isLockEnabled: false,
      retrieveSession: jasmine.createSpy('retrieveSession').and.returnValue({
        id: 'initial'
      }),
      persistSession: jasmine
        .createSpy('persistSession')
        .and.callFake((session) => persistedSessions.push(session)),
      expireSession: jasmine.createSpy('expireSession')
    }

    processSessionStoreOperations(
      {
        process: (session) => ({ ...session, id: 'updated' }),
        after
      },
      sessionStoreStrategy
    )

    expect(sessionStoreStrategy.expireSession).not.toHaveBeenCalled()
    expect(sessionStoreStrategy.persistSession).toHaveBeenCalledTimes(1)
    expect(persistedSessions[0]).toEqual(
      jasmine.objectContaining({
        id: 'updated',
        expire: String(now.getTime() + 15 * 60 * 1000)
      })
    )
    expect(after).toHaveBeenCalledWith(persistedSessions[0])
  })

  it('should expire sessions instead of persisting them when they are expired', () => {
    const sessionStoreStrategy = {
      isLockEnabled: false,
      retrieveSession: jasmine.createSpy('retrieveSession').and.returnValue({
        id: 'initial'
      }),
      persistSession: jasmine.createSpy('persistSession'),
      expireSession: jasmine.createSpy('expireSession')
    }

    processSessionStoreOperations(
      {
        process: () => getExpiredSessionState()
      },
      sessionStoreStrategy
    )

    expect(sessionStoreStrategy.expireSession).toHaveBeenCalledTimes(1)
    expect(sessionStoreStrategy.persistSession).not.toHaveBeenCalled()
  })

  it('should retry later when a valid lock is already held', () => {
    let currentSession = { id: 'initial', lock: `busy--${now.getTime()}` }
    const persistSession = jasmine.createSpy('persistSession').and.callFake(
      (session) => {
        currentSession = session
      }
    )
    const after = jasmine.createSpy('after')
    const sessionStoreStrategy = {
      isLockEnabled: true,
      retrieveSession: () => currentSession,
      persistSession,
      expireSession: jasmine.createSpy('expireSession')
    }

    processSessionStoreOperations(
      {
        process: (session) => ({ ...session, id: 'updated' }),
        after
      },
      sessionStoreStrategy
    )

    expect(persistSession).not.toHaveBeenCalled()
    expect(after).not.toHaveBeenCalled()

    currentSession = { id: 'initial' }
    jasmine.clock().tick(LOCK_RETRY_DELAY)

    expect(persistSession).toHaveBeenCalled()
    expect(after).toHaveBeenCalledWith(
      jasmine.objectContaining({
        id: 'updated'
      })
    )
  })

  it('should process buffered operations in order', () => {
    const calls = []
    let currentSession = { id: 'initial' }
    const sessionStoreStrategy = {
      isLockEnabled: false,
      retrieveSession: () => currentSession,
      persistSession: jasmine.createSpy('persistSession').and.callFake(
        (session) => {
          currentSession = session
        }
      ),
      expireSession: jasmine.createSpy('expireSession')
    }

    processSessionStoreOperations(
      {
        process: (session) => {
          calls.push('first')
          processSessionStoreOperations(
            {
              process: (bufferedSession) => {
                calls.push('second')
                return { ...bufferedSession, second: true }
              }
            },
            sessionStoreStrategy
          )
          return { ...session, first: true }
        }
      },
      sessionStoreStrategy
    )

    expect(calls).toEqual(['first', 'second'])
    expect(currentSession).toEqual(
      jasmine.objectContaining({
        id: 'initial',
        first: true,
        second: true
      })
    )
  })

  it('should create lock values with the uuid and timestamp format', () => {
    expect(createLock()).toMatch(
      /^[0-9a-f-]+--1704067200000$/
    )
  })

  for (const failingStep of ['retrieveSession', 'persistSession', 'process', 'after']) {
    it('continues with each queued strategy after a failure in ' + failingStep, () => {
      let stored = { id: 'first' }
      const second = jasmine.createSpy('second')
      const secondStrategy = { retrieveSession: () => ({ id: 'second' }) }
      const fail = () => {
        processSessionStoreOperations({ process: second }, secondStrategy)
        throw new Error(failingStep)
      }
      const strategy = {
        isLockEnabled: true,
        retrieveSession: () => stored,
        persistSession: session => { stored = session }
      }
      const operations = { process: session => session, after() {} }
      if (failingStep in strategy) strategy[failingStep] = fail
      else operations[failingStep] = fail
      expect(() => processSessionStoreOperations(operations, strategy)).toThrowError(failingStep)
      expect(second).toHaveBeenCalledOnceWith({ id: 'second' })
      expect(stored.lock).toBeUndefined()
    })
  }

  it('preserves the original error when lock release throws and when later queued ops also fail', () => {
    let stored = { id: 'first' }
    let persistCalls = 0
    const strategy = {
      isLockEnabled: true,
      retrieveSession: () => stored,
      persistSession: (session) => {
        persistCalls += 1
        if (persistCalls === 1) {
          stored = session
          return
        }
        throw new Error('unlock-failed')
      }
    }
    const secondStrategy = {
      isLockEnabled: false,
      retrieveSession: () => ({ id: 'second' }),
      persistSession: () => {}
    }
    const second = jasmine.createSpy('second').and.throwError('second-failure')

    expect(() =>
      processSessionStoreOperations(
        {
          process: () => {
            processSessionStoreOperations(
              { process: second },
              secondStrategy
            )
            throw new Error('original-process-error')
          }
        },
        strategy
      )
    ).toThrowError('original-process-error')
    expect(persistCalls).toBe(2)
    expect(second).toHaveBeenCalledOnceWith({ id: 'second' })
  })

})
