import test from 'node:test'
import assert from 'node:assert/strict'
import { compile } from '../src/check.mjs'
import { compileProject } from '../src/project.mjs'
import { splitProgram } from '../src/graph.mjs'
import { emitDeclarations, emitRSCDeclarations } from '../src/declarations.mjs'

const sample = `
record Preset { title: String, ink: Color }
record Account { privateName: String }
type Choice<T> = Selected(T) | Missing
server source admin.profile(id: Int)->Account
source api.search(query: String)->List<Preset>
react component Picker(value: String, onSelect: Action<String>)
react component Tag(label: String)
component Child() {view { Tag("Nested") }}
client component Shelf(query:String, pinned: Choice<Preset> = Missing, footer:View?) {
    resource hits = api.search(query).latest()
    view { Child slot footer }
}
client component Filter(start:Int=0) {
    state text = ""
    action pick(s:String){edit{text=s}}
    view { Picker(text,pick) Tag("Also here") }
}
server component Catalog(id:Int, search:String="Ocean") {
    resource account=admin.profile(id).latest()
    view {Shelf(search) Filter}
}`

const generate = (src) => emitRSCDeclarations(splitProgram(compile(src)))

test('RSC server describes entry parameters, merged sources, cancellation and read hooks', () => {
  const { server } = generate(sample)
  assert.match(
    server,
    /export type Props = \{\s+readonly id: number\s+readonly search\?: string \| undefined\s+\}/
  )
  assert.match(server, /readonly "admin\.profile": Source<\{ readonly id: number \}, FrameAccount>/)
  assert.match(
    server,
    /readonly "api\.search": Source<\{ readonly query: string \}, ReadonlyArray<FramePreset>>/
  )
  assert.match(server, /import type \{ Props as IslandProps \} from "\.\/Frame\.client\.mjs"/)
  assert.match(server, /export type \{ IslandProps \}/)
  assert.match(server, /Island\?: React\.ComponentType<IslandProps>/)
  assert.match(server, /onRead\?\(event: ReadEvent\): void/)
  assert.match(server, /onError\?\(error: unknown, detail:/)
  assert.match(server, /signal\?: AbortSignal/)
  assert.match(server, /export default Page/)
  assert.doesNotMatch(server, /components\?|cssText|jsonSource|use client|TagProps|PickerProps/)
})

test('island declarations exclude server names and correlate each public root with its own inputs', () => {
  const { client } = generate(sample)
  assert.match(
    client,
    /readonly name: "Shelf"\s+readonly inputs: \{\s+readonly query: string\s+readonly pinned\?: FrameChoice<FramePreset>/
  )
  assert.match(client, /readonly name: "Filter"\s+readonly inputs: \{\s+readonly start\?: number/)
  assert.doesNotMatch(client, /admin|Account|privateName|Catalog|readonly footer|readonly name: "Child"/)
  assert.match(client, /readonly "api\.search": Source</)
  assert.match(client, /readonly tag: "Ready", readonly values: readonly \[ReadonlyArray<FramePreset>\]/)
  assert.match(client, /readonly tag: "Failed", readonly values: readonly \[string\]/)
  assert.match(client, /readonly resources: ReadonlyArray<ResourceSnapshot>/)
  assert.match(client, /readonly Picker: React\.ComponentType<PickerProps>/)
  assert.match(client, /readonly onSelect: \(value: string\) => void/)
  assert.equal((client.match(/readonly Tag: React\.ComponentType/g) ?? []).length, 1)
  assert.match(client, /configure\(options: Options & \{ components: Components \}\)/)
  for (const name of [
    'cssText',
    'initialResources',
    'onResource',
    'jsonSource',
    'querySource',
    'createResourceCache',
    'export default Island'
  ])
    assert.ok(client.includes(name), name)
})

test('no client code or phantom adapter is declared for a server-only page', () => {
  const out = generate('server component Index(){view{Title("Welcome")}}')
  assert.equal(out.client, 'export {}\n')
  assert.doesNotMatch(out.server, /Frame\.client|Island|cssText|declare function jsonSource/)
  assert.match(out.server, /declare const Page: React\.ComponentType<Props>/)
  assert.throws(() => generate('component Index(){view{}}'), /server component/)
  assert.throws(() => generate('server component Index(ref:String){view{}}'), { code: 'E1009' })
})

test('RSC declarations deduplicate shared source signatures and exclude local-only island inputs', () => {
  const { server, client } = generate(`
    source api.title()->String
    client component Canvas(lines:Paths=trace(12,1),children:View?){
      resource text=api.title().latest()
      view{slot children}
    }
    server component Page(){
      resource text=api.title().latest()
      view{Canvas}
    }
  `)
  assert.equal(server.match(/"api\.title": Source/g)?.length, 1)
  assert.match(client, /readonly inputs: Record<string, never>/)
  assert.doesNotMatch(client, /readonly (?:lines\?|children\?)/)
  assert.match(client, /configure\(options\?: Options\)/)
})

test('a serialized linked graph preserves exact island names and disambiguates data aliases', () => {
  const ir = compileProject(
    {
      'first-file.frame': 'export record Item { first:Int }',
      'more/next_parts.frame': 'export record Item { second:String }',
      'Views.frame': `import {Item as Left} from "./first-file"
        import {Item as Right} from "./more/next_parts"
        export client component Split(a:Left,b:Right){view{Text(b.second)}}`,
      'Page.frame': `import {Item as A} from "./first-file"
        import {Item as B} from "./more/next_parts"
        import {Split as Results} from "./Views"
        server component Page(){view{Results(A(3),B("ok"))}}`
    },
    'Page'
  )
  const graph = splitProgram(ir)
  const frozen = JSON.stringify(graph)
  const out = emitRSCDeclarations(graph)
  assert.equal(JSON.stringify(graph), frozen)
  assert.deepEqual(emitRSCDeclarations(JSON.parse(frozen)), out)
  assert.ok(out.client.includes('readonly name: ' + JSON.stringify(graph.roots[0])))
  assert.match(out.client, /readonly a: FrameItem\s+readonly b: FrameItem2/)
  assert.doesNotMatch(out.client, /type Frame__Fm_/)
})

test('ordinary declarations reject server entries and omit unused server signatures', () => {
  assert.throws(() => emitDeclarations(compile(sample)), { code: 'E1130' })
  const out = emitDeclarations(compile(sample + '\ncomponent Main(){view{Shelf("hi")}}'))
  assert.match(out, /readonly "api\.search": Source</)
  assert.doesNotMatch(out, /admin|Account|privateName|Catalog|PickerProps/)
})
