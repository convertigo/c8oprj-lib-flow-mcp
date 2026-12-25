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
  const text = input.text.trim().toLowerCase()
  if (text.length > 40) {
    throw { code: "TEXT_TOO_LONG", message: "Search with 40 characters at most." }
  }
  const tools = [
    { id: 1, name: "Band saw", room: "Wood", free: 2 },
    { id: 2, name: "Hand drill", room: "Wood", free: 0 },
    { id: 3, name: "Bench grinder", room: "Metal", free: 1 },
  ]
  const items = tools.filter(tool => (input.room == "" || tool.room == input.room) && tool.name.toLowerCase().includes(text))
  return { items, total: items.length }
}
```

- `accessibility: "public"` lets a page or a client call the Flow; without it the Flow is private.
- An input arrives as text over HTTP: declare its type and its default.
- A Flow does all the work on the data; the page calls it and shows its result.
- An outside service: `http.get({ url })`, its address in `config.*` of `_flow/engine.yaml`, never called by the browser.
- Data to keep between calls: not a list in the Flow, `c8o guide entities`.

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
  </Variables>
  <Structure>
    <PageShell $$id="shell" maxWidth="960px" padding="24px" gap="16px"><Children>
      <Text $$id="title" as="h1" text="Workshop tools" />
      <Form $$id="search" ariaLabel="Search tools">
        <Children>
          <Input $$id="textInput" label="Name" bind:value={page.text} />
          <Select $$id="roomSelect" label="Room" bind:value={page.room}
            options={[{ value: "", label: "All rooms" }, { value: "Wood", label: "Wood" }, { value: "Metal", label: "Metal" }]} />
          <Button $$id="searchButton" label="Search" type="submit" />
        </Children>
        <Events><OnSubmit $$id="submit"><Actions>
          <CallSequence $$id="searchTools" requestable=".SearchTools"><Variables>
            <Variable name="text" value="@page.text" />
            <Variable name="room" value="@page.room" />
          </Variables></CallSequence>
        </Actions></OnSubmit></Events>
      </Form>
      <Status $$id="searchStatus" actionId="searchTools" />
      <ForEach $$id="tools" source="@.SearchTools.items" context="tool">
        <Children>
          <Card $$id="toolCard" padding="16px"><Children>
            <Text $$id="toolName" as="h2" text="@tool.name" />
            <Text $$id="toolRoom" text="@tool.room" />
            <Text $$id="toolFree" text={"Free: " + tool.free} />
          </Children></Card>
        </Children>
        <Else><Text $$id="noTool" text="No tool matches." /></Else>
      </ForEach>
    </Children></PageShell>
  </Structure>
  <Events><OnMount $$id="load"><Actions>
    <CallSequence $$id="firstSearch" requestable=".SearchTools" />
  </Actions></OnMount></Events>
</FlowComponent>
```

- `$$id` names each object once; `@.SearchTools.items` is the last result of the Flow, `@page.text` a State, `@tool.name` the current item.
- `Status` shows the wait and the refusal of the action `searchTools`.

## The test

```sh
c8o sync                          # validates and saves both files, REFUSED says the line and the fix
c8o run SearchTools text=saw      # the result as JSON
c8o view                          # the page's address, to open in the browser
```

A block or a widget you miss: `c8o blocks <word>`, then `c8o block <Name>` for its properties.
