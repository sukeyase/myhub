// Ambient .vue module declaration — no imports/exports so this is a script (ambient) file.
// This provides type resolution for all .vue imports including dynamic await import().
declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const component: DefineComponent<Record<string, never>, Record<string, never>, any>
  export default component
}
