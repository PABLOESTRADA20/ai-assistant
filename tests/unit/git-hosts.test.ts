import { describe, expect, it } from 'vitest'
import { parseRepoRef, repoKey } from '@/app/lib/git-hosts'

describe('parseRepoRef', () => {
  it('acepta hosts válidos de GitHub/GitLab/Bitbucket', () => {
    expect(parseRepoRef('https://github.com/owner/repo')?.platform).toBe('github')
    expect(parseRepoRef('https://gitlab.com/grupo/proyecto')?.platform).toBe('gitlab')
    expect(parseRepoRef('https://bitbucket.org/espacio/repo')?.platform).toBe('bitbucket')
    expect(parseRepoRef('git@github.com:owner/repo.git')?.platform).toBe('github')
  })

  it('rechaza hosts que solo terminan con el dominio (no SSRF por nombre parecido)', () => {
    expect(parseRepoRef('https://evilgithub.com/owner/repo')).toBeNull()
    expect(parseRepoRef('https://notgitlab.com/grupo/proyecto')).toBeNull()
    expect(parseRepoRef('git@fakebitbucket.org:espacio/repo.git')).toBeNull()
  })

  it('mantiene owner/repo como GitHub por defecto y normaliza claves', () => {
    const ref = parseRepoRef('owner/repo')
    expect(ref?.platform).toBe('github')
    expect(ref && repoKey(ref)).toBe('owner/repo')
    expect(parseRepoRef('gitlab:grupo/sub/proyecto')?.full).toBe('grupo/sub/proyecto')
  })
})
