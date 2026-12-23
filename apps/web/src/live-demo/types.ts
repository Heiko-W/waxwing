/** Shapes recorded from the Stalwart fixture by `scripts/record-live-demo.mjs`. */

export interface DemoBlob {
  readonly type: string
  readonly base64: string
}

export interface DemoGetResult {
  readonly accountId: string
  readonly state: string
  readonly list: Record<string, unknown>[]
  readonly notFound: string[]
}

export interface LiveDemoFixture {
  readonly recordedAt: string
  readonly source: string
  readonly session: Record<string, unknown>
  readonly accountId: string
  readonly mailboxes: DemoGetResult
  readonly emails: DemoGetResult
  readonly threads: DemoGetResult
  readonly identities: DemoGetResult
  readonly addressBooks: DemoGetResult
  readonly contactCards: DemoGetResult
  readonly vacation: DemoGetResult
  readonly quota: DemoGetResult
  readonly blobs: Record<string, DemoBlob>
}

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

export type MethodCall = [string, Record<string, unknown>, string]
export type MethodResponse = [string, Record<string, unknown>, string]
