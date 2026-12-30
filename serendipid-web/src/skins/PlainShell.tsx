import NavBar from "@/components/NavBar";

/** The shell of the plain look: the nav bar above the page. */
export default function PlainShell({ children }: { children: React.ReactNode }) {
  return (
    <>
      <NavBar />
      <main className="flex-1">{children}</main>
    </>
  );
}
