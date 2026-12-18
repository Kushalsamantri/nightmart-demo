import { describe, it, expect } from 'vitest'
import {
  hashPassword,
  verifyPassword,
  generateSessionToken,
  hashSessionToken,
} from '../../backend/src/utils/security.js'

describe('NightMart Security Utilities', () => {
  it('should hash a password', () => {
    const hash = hashPassword('NightMart@123')

    expect(hash).toContain(':')
    expect(hash).not.toBe('NightMart@123')
  })

  it('should generate different salted hashes', () => {
    const first = hashPassword('NightMart@123')
    const second = hashPassword('NightMart@123')

    expect(first).not.toBe(second)
  })

  it('should verify the correct password', () => {
    const hash = hashPassword('NightMart@123')

    expect(verifyPassword('NightMart@123', hash)).toBe(true)
  })

  it('should reject an incorrect password', () => {
    const hash = hashPassword('NightMart@123')

    expect(verifyPassword('WrongPassword', hash)).toBe(false)
  })

  it('should reject malformed password hashes', () => {
    expect(verifyPassword('password', 'invalid-hash')).toBe(false)
    expect(verifyPassword('password', ':')).toBe(false)
  })

  it('should generate secure session tokens', () => {
    const first = generateSessionToken()
    const second = generateSessionToken()

    expect(first).toHaveLength(43)
    expect(first).not.toBe(second)
  })

  it('should consistently hash session tokens', () => {
    const token = generateSessionToken()

    expect(hashSessionToken(token)).toBe(hashSessionToken(token))
    expect(hashSessionToken(token)).toHaveLength(64)
  })

  it('should produce different hashes for different tokens', () => {
    expect(hashSessionToken('token-one'))
      .not.toBe(hashSessionToken('token-two'))
  })
})
