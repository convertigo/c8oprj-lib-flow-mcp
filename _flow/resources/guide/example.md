# A Small Whole Application

One Flow, its page and its test, to read once before the first files of a new project.

These two files are a working application: imitate their forms, not their
subject. They stay in this guide: nothing to remove from your project.

## The Flow: `_flow/flows/SearchTools.flow.js`

```javascript
const _flow = {
  sourceVersion: 3,
  accessibility: "public",
  inputs: {
    text: { type: "string", default: "" },
    room: { type: "string", default: "" },
  },
}

function SearchTools({ input, config, result }) {
  // A refusal is a code for the page and a sentence for the user.
  const wanted = input.text.trim().toLowerCase()
  if (wanted.length > 40) {
    throw { code: "TEXT_TOO_LONG", message: "Search with 40 characters at most." }
  }
  const tools = [
    { id: 1, name: "Hand drill", room: "Wood", free: 0 },
    { id: 2, name: "Bench grinder", room: "Metal", free: 1 },
    { id: 3, name: "Band saw", room: "Wood", free: 2 },
  ]
  const items = tools
    .filter(tool => (input.room == "" || tool.room == input.room) && tool.name.toLowerCase().includes(wanted))
    .toSorted((a, b) => a.room.localeCompare(b.room) || a.name.localeCompare(b.name))
  const free = items.filter(tool => tool.free > 0).length
  return { items, total: items.length, free }
}
```

- `accessibility: "public"`: anyone calls the Flow, without signing in. Only for data everyone may read; private by default, users and rights in `c8o guide entities`.
- An input arrives as text over HTTP: declare its type and its default.
- A Flow does all the work on the data; the page calls it and shows its result.
- Constants and lists stand inside the function, under a name that is not a block family (`text`, `list`, `json`, `http`); outside it, only `_flow`, `flow.import` and other functions.
- A list is filtered, mapped and sorted by arrows of one expression, without index: `toSorted` with its comparator, never `sort`; more in `c8o guide authoring/collections`.
- Distinct values, for the choices of a `Select`: a loop, without `Set`:

```javascript
  const rooms = json.array({ itemType: { type: "string" } })
  for (const tool of tools) {
    if (!rooms.includes(tool.room)) { rooms.push(tool.room) }
  }
```

- An outside service: `http.get({ url })`, its address in `config.*` of `_flow/engine.yaml`, never called by the browser.
- Data to keep between calls: not a list in the Flow, `c8o guide entities`. Data you made up is called sample data, on the page and in your answer.

## The page: `_flow/frontbuilder/svelte/model/<App>/src/routes/+page.flow.svelte`

```svelte
<script module>
  export const _flow = {
    sourceVersion: 2,
    app: { id: "App", title: "Workshop", locale: "en" },
    page: { id: "tools", route: "/", title: "Workshop tools" },
  };
</script>

<FlowComponent $$id="toolsPage">
  <Variables>
    <State $$id="text" type="string" value="" />
    <State $$id="room" type="string" value="" />
    <State $$id="found" value={{}} />
  </Variables>
  <Structure>
    <PageShell $$id="shell" maxWidth="960px" padding="24px" gap="16px"><Children>
      <PageHeader $$id="header" title="Workshop tools" description="Find a tool and its room. Sample data." />
      <Card $$id="searchCard" padding="16px"><Children>
        <Form $$id="search" ariaLabel="Search tools">
          <Children>
            <GridLayout $$id="fields" minColumnWidth="220px" gap="12px"><Children>
              <Input $$id="textInput" label="Name" bind:value={page.text} />
              <Select $$id="roomSelect" label="Room" placeholder="All rooms" bind:value={page.room}
                options={[{ value: "Wood", label: "Wood" }, { value: "Metal", label: "Metal" }]} />
            </Children></GridLayout>
            <Button $$id="searchButton" label="Search" type="submit" />
          </Children>
          <Events><OnSubmit $$id="submit"><Actions>
            <CallSequence $$id="searchTools" requestable=".SearchTools" $$out="page.found"><Variables>
              <Variable name="text" value="@page.text" />
              <Variable name="room" value="@page.room" />
            </Variables></CallSequence>
          </Actions></OnSubmit></Events>
        </Form>
      </Children></Card>
      <Status $$id="searchStatus" actionId="searchTools" loadingText="Searching..." />
      <Status $$id="loadStatus" actionId="firstSearch" loadingText="Loading the tools..." />
      <If $$id="answered" test="@page.found.items"><Then>
        <StatCard $$id="count" label="Tools found" value="@page.found.total" tone="primary" icon="search"
          hint={page.found.free + " free now"} />
        <DataTable $$id="tools" caption="Tools" source="@page.found.items" filterable={false} pageSize={10}
          emptyText="No tool matches. Try another name or room."
          columns={[
            { path: "name", label: "Name", emphasis: true },
            { path: "room", label: "Room" },
            { path: "free", label: "Free", format: "number" }
          ]} />
      </Then></If>
    </Children></PageShell>
  </Structure>
  <Events><OnMount $$id="load"><Actions>
    <CallSequence $$id="firstSearch" requestable=".SearchTools" $$out="page.found" />
  </Actions></OnMount></Events>
</FlowComponent>
```

- `$$id` names each object once. `$$out="page.found"` keeps the answer of the Flow in a State.
- Between quotes, one text or one whole `@` path: `"@page.found.items"`, or `"@.SearchTools.total"`, the last answer, without a State.
- A computed value goes between braces, where `@` does not exist: `{page.found.free + " free now"}`, the number and its words in one text.
- `DataTable` is a table, and cards on a phone. A layout of your own per item: `<ForEach $$id="cards" source="@page.found.items" context="tool"><Children>`, which reads `"@tool.name"`.
- A `Status` per call shows its wait and its refusal; the `If` says nothing of the list before an answer.

## The test

```sh
c8o sync                          # validates and saves both files, REFUSED says the line and the fix
c8o run SearchTools text=saw      # the result as JSON
c8o view                          # the preview: work and check the page there, in the browser
c8o frontend-svelte-action actionId=build   # before you give an address: <server>/convertigo/projects/<Project>/DisplayObjects/mobile/, one quick check there
```

A block you miss: `c8o blocks <word>`, then `c8o block <name>` for its properties; a widget: `c8o block <Widget>`.
By MCP without the files: `code-set` writes each one, `code-run` runs the Flow, `frontend-svelte-action` `dev.sync` gives the page.
