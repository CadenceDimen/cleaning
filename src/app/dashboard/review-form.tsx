"use client";

/** Review form for a paid booking — posts to /api/reviews and reloads. */
export function ReviewForm({ bookingId }: { bookingId: string }) {
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        await fetch("/api/reviews", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            bookingId,
            rating: Number(fd.get("rating")),
            text: fd.get("text"),
          }),
        });
        location.reload();
      }}
    >
      <select name="rating" defaultValue="5" aria-label="Rating">
        {[5, 4, 3, 2, 1].map((n) => (
          <option key={n} value={n}>
            {n} star{n > 1 ? "s" : ""}
          </option>
        ))}
      </select>
      <input name="text" placeholder="How did it go?" />
      <button type="submit">Submit review</button>
    </form>
  );
}
