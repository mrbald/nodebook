declare module 'js-yaml' {
  export class Type {
    constructor(tag: string, options: { kind: 'scalar' | 'sequence' | 'mapping'; multi?: boolean })
  }
  export interface Schema { extend(types: Type[]): Schema }
  export const FAILSAFE_SCHEMA: Schema
  export function load(text: string, options?: { schema?: Schema }): unknown
}
