import { describe, it, expect, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { theme, ThemeProvider } from "@liftedinit/ui";
import {
  HashRouter,
  Link,
  Outlet,
  Route,
  Routes,
  useParams,
} from "react-router-dom";
import { Search } from "./search";

function Probe({ label }: { label: string }) {
  const { hash, address } = useParams();
  return <p>{`${label} ${hash ?? address}`}</p>;
}

// Mirrors the nested route table in main.tsx so the search box is exercised
// against the same router setup the app uses.
function App() {
  return (
    <ThemeProvider theme={theme}>
      <HashRouter>
        <Routes>
          <Route
            path="/"
            element={
              <div>
                <Search />
                <Link to="/blocks">All blocks</Link>
                <Outlet />
              </div>
            }
          >
            <Route index element={<p>home</p>} />
            <Route path="blocks">
              <Route index element={<p>block list</p>} />
              <Route path=":hash" element={<Probe label="block" />} />
            </Route>
            <Route path="transactions">
              <Route path=":hash" element={<Probe label="transaction" />} />
            </Route>
            <Route path="addresses">
              <Route path=":address" element={<Probe label="address" />} />
            </Route>
          </Route>
        </Routes>
      </HashRouter>
    </ThemeProvider>
  );
}

async function search(term: string) {
  const user = userEvent.setup();
  await user.type(screen.getByRole("textbox"), `${term}{Enter}`);
}

describe("Search", () => {
  beforeEach(() => {
    window.location.hash = "";
  });

  it("renders the index route", () => {
    render(<App />);
    expect(screen.getByText("home")).toBeInTheDocument();
  });

  it("navigates to a block by height", async () => {
    render(<App />);
    await search("12345");
    expect(await screen.findByText("block 12345")).toBeInTheDocument();
    expect(window.location.hash).toBe("#/blocks/12345");
  });

  it("navigates to a transaction by hash", async () => {
    const hash = "ab".repeat(32);
    render(<App />);
    await search(hash);
    expect(await screen.findByText(`transaction ${hash}`)).toBeInTheDocument();
  });

  it("navigates to an address", async () => {
    const address = "m" + "a1".repeat(25);
    render(<App />);
    await search(address);
    expect(await screen.findByText(`address ${address}`)).toBeInTheDocument();
  });

  it("stays put for a term that matches nothing", async () => {
    render(<App />);
    await search("not a valid term");
    expect(screen.getByText("home")).toBeInTheDocument();
  });

  it("follows links between routes", async () => {
    render(<App />);
    await userEvent.setup().click(screen.getByText("All blocks"));
    expect(await screen.findByText("block list")).toBeInTheDocument();
  });
});
