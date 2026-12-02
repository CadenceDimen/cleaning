import Link from "next/link";

export default function Home() {
  return (
    <div>
      <h1>Book a trusted cleaner in Manhattan</h1>
      <p className="subtitle">
        Verified independent cleaners. Pay the platform, funds released when the job&apos;s done.
      </p>
      <Link className="btn" href="/search">Find a cleaner</Link>
    </div>
  );
}
