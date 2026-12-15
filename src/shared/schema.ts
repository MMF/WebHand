/**
 * A strict subset of JSON Schema that tool definitions use, and that both Ollama
 * (`tools[].function.parameters`) and OpenAI-compatible servers accept.
 *
 * Schemas are written `as const satisfies ObjectSchema`, and `Infer<S>` derives the
 * argument type from the schema, so each tool's args are typed from a single source
 * of truth with no `any`.
 */

interface Described {
  readonly description?: string;
}

export interface StringSchema extends Described {
  readonly type: 'string';
  readonly enum?: readonly string[];
  /** 'json': JSON text; a model that sends an object or array instead gets it stringified. */
  readonly format?: 'uri' | 'date' | 'date-time' | 'json';
  readonly minLength?: number;
  readonly maxLength?: number;
}

export interface NumberSchema extends Described {
  readonly type: 'number' | 'integer';
  readonly minimum?: number;
  readonly maximum?: number;
}

export interface BooleanSchema extends Described {
  readonly type: 'boolean';
}

export interface ArraySchema extends Described {
  readonly type: 'array';
  readonly items: JSONSchema;
  readonly minItems?: number;
  readonly maxItems?: number;
}

export interface ObjectSchema extends Described {
  readonly type: 'object';
  readonly properties: Readonly<Record<string, JSONSchema>>;
  readonly required?: readonly string[];
  readonly additionalProperties?: false;
}

/** A value that may be one of several shapes, e.g. click(ref) or click({x, y}). */
export interface AnyOfSchema extends Described {
  readonly anyOf: readonly JSONSchema[];
}

export type JSONSchema =
  | StringSchema
  | NumberSchema
  | BooleanSchema
  | ArraySchema
  | ObjectSchema
  | AnyOfSchema;

type Simplify<T> = { [K in keyof T]: T[K] } & {};

type InferObject<S extends ObjectSchema> = Simplify<
  {
    -readonly [K in keyof S['properties'] as K extends RequiredKeys<S> ? K : never]: Infer<
      S['properties'][K]
    >;
  } & {
    -readonly [K in keyof S['properties'] as K extends RequiredKeys<S> ? never : K]?: Infer<
      S['properties'][K]
    >;
  }
>;

type RequiredKeys<S extends ObjectSchema> = S['required'] extends readonly (infer R)[]
  ? R & string
  : never;

/** Derive the TypeScript type described by a schema. */
export type Infer<S> = S extends { readonly anyOf: readonly (infer U)[] }
  ? Infer<U>
  : S extends { readonly type: 'string'; readonly enum: readonly (infer E)[] }
    ? E
    : S extends { readonly type: 'string' }
      ? string
      : S extends { readonly type: 'number' | 'integer' }
        ? number
        : S extends { readonly type: 'boolean' }
          ? boolean
          : S extends { readonly type: 'array'; readonly items: infer I }
            ? Infer<I>[]
            : S extends ObjectSchema
              ? InferObject<S>
              : never;
