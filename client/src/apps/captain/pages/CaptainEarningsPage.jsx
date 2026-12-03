export default function CaptainEarningsPage() {
  const data = null;

  return (
    <main className="mx-auto max-w-5xl space-y-5 px-4 py-6">
      <a href="/captain" className="text-sm font-bold underline">← Captain home</a>
      <h1 className="text-3xl font-black">Earnings</h1>
      <p role="status" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
        Earnings are unavailable until Person 2 provides the ride history or ledger API. No earnings are estimated here.
      </p>
      <section className="grid gap-4 sm:grid-cols-3">
        {[['Today', data?.today], ['This week', data?.weekly], ['Completed rides', data?.completedRides]].map(([label, value]) => (
          <div key={label} className="rounded-2xl bg-white p-5"><p className="text-sm text-gray-500">{label}</p>
            <p className="mt-1 text-2xl font-black">{value == null ? '—' : label === 'Completed rides' ? value : `₹${value}`}</p></div>
        ))}
      </section>
      <section className="overflow-x-auto rounded-2xl bg-white p-5">
        <h2 className="mb-3 text-xl font-black">Per-ride earnings</h2>
        <table className="w-full min-w-[560px] text-left text-sm">
          <thead><tr className="border-b text-gray-500"><th className="p-3">Ride</th><th className="p-3">Date</th><th className="p-3">Fare</th><th className="p-3">Your earnings</th></tr></thead>
          <tbody>{(data?.rides || []).map((ride) => <tr key={ride.id} className="border-b last:border-0">
            <td className="p-3">{ride.id}</td><td className="p-3">{ride.completedAt ? new Date(ride.completedAt).toLocaleDateString() : '—'}</td>
            <td className="p-3">₹{ride.fare ?? '—'}</td><td className="p-3 font-bold">₹{ride.earning ?? '—'}</td>
          </tr>)}
          {!data?.rides?.length && <tr><td colSpan="4" className="p-6 text-center text-gray-500">No earnings records available.</td></tr>}</tbody>
        </table>
      </section>
      {data && <p className="text-sm font-bold">Rating: ★ {data.rating ?? '—'}</p>}
    </main>
  );
}
