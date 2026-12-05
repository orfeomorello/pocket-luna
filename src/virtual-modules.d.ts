declare module 'virtual:character-roster' {
  import type { BuiltinCharacterManifest } from './character/roster'
  const roster: BuiltinCharacterManifest[]
  export default roster
}
