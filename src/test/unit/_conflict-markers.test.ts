import { describe, expect, it } from 'vitest'
import { hasConflictMarkers } from '../../main/ts/formats/_conflict-markers.ts'

describe('hasConflictMarkers', () => {
  it('finds each marker a git merge leaves, with a label or without', () => {
    for (const marker of ['<<<<<<< HEAD', '||||||| base', '=======', '>>>>>>> feature']) {
      expect(hasConflictMarkers(`{\n${marker}\n}`)).toBe(true)
    }
  })

  it('finds a marker on a CRLF line', () => {
    expect(hasConflictMarkers('a\r\n=======\r\nb\r\n')).toBe(true)
  })

  it('ignores marker characters that are not a whole marker at the start of a line', () => {
    expect(hasConflictMarkers('  =======\n')).toBe(false)
    expect(hasConflictMarkers('========\n')).toBe(false)
    expect(hasConflictMarkers('"x": "<<<<<<< not a marker"\n')).toBe(false)
  })
})
