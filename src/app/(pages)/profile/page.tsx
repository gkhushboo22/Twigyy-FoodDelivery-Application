"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";

const CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Pune",
  "Chennai",
] as const;

const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;

interface ProfileState {
  diet: (typeof DIETS)[number];
  allergens: string[];
  budget: number;
  city: (typeof CITIES)[number];
  address: string;
  lat: number;
  lng: number;
}

export default function ProfilePage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [unauthorized, setUnauthorized] = useState(false);
  const [diet, setDiet] = useState<(typeof DIETS)[number]>("veg");
  const [allergens, setAllergens] = useState("");
  const [budget, setBudget] = useState("500");
  const [city, setCity] = useState<(typeof CITIES)[number]>("Bengaluru");
  const [address, setAddress] = useState("");
  const [lat, setLat] = useState("");
  const [lng, setLng] = useState("");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const profileRes = await fetch("/api/profile");

        if (!active) return;

        if (profileRes.status === 401) {
          setUnauthorized(true);
          setLoading(false);
          router.replace("/login");
          return;
        }

        if (!profileRes.ok) {
          setError("Failed to load profile.");
          setLoading(false);
          return;
        }

        const profile = (await profileRes.json()) as ProfileState;
        setDiet(profile.diet);
        setAllergens(profile.allergens.join(", "));
        setBudget(String(profile.budget));
        setCity(profile.city);
        setAddress(profile.address);
        setLat(String(profile.lat));
        setLng(String(profile.lng));
      } catch {
        if (active) setError("Network error while loading profile.");
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [router]);

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setStatusMessage(null);
    setSaving(true);

    try {
      const allergenList = allergens
        .split(",")
        .map((item) => item.trim())
        .filter((item) => item.length > 0);

      const payload: Record<string, unknown> = {
        diet,
        allergens: allergenList,
        budget: Number(budget),
        city,
        address,
      };
      if (lat.trim() !== "" && lng.trim() !== "") {
        payload.lat = Number(lat);
        payload.lng = Number(lng);
      }

      const response = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = (await response.json()) as ProfileState & {
        error?: { message?: string };
      };

      if (!response.ok) {
        setError(data.error?.message ?? "Failed to update profile.");
        return;
      }

      setAllergens(data.allergens.join(", "));
      setLat(String(data.lat));
      setLng(String(data.lng));
      setStatusMessage("Profile saved.");
    } catch {
      setError("Network error while saving profile.");
    } finally {
      setSaving(false);
    }
  }

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  if (loading) {
    return (
      <main className="mx-auto max-w-2xl px-6 py-12 text-sm text-neutral-600">
        Loading profile...
      </main>
    );
  }

  if (unauthorized) {
    return (
      <main className="mx-auto max-w-md px-6 py-12">
        <h1 className="text-xl font-semibold">Sign in required</h1>
        <p className="mt-2 text-sm text-neutral-600">
          Please log in to view and edit your profile.
        </p>
        <div className="mt-4 flex gap-3">
          <Link
            href="/login"
            className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white"
          >
            Log in
          </Link>
          <Link
            href="/signup"
            className="rounded-md border border-neutral-300 bg-white px-4 py-2 text-sm font-medium"
          >
            Sign up
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-8 px-6 py-12">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Profile</h1>
          <p className="text-sm text-neutral-600">
            Update your food preferences, budget, and delivery address.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href="/chat"
            className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-neutral-800"
          >
            Open Genie Chat
          </Link>
          <button
            type="button"
            onClick={handleLogout}
            className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-sm hover:bg-neutral-100"
          >
            Log out
          </button>
        </div>
      </div>

      <form
        onSubmit={handleSave}
        className="flex flex-col gap-4 rounded-lg border border-neutral-200 bg-white p-6"
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-sm">
            City
            <select
              value={city}
              onChange={(e) => {
                const nextCity = e.target.value as (typeof CITIES)[number];
                if (nextCity !== city) {
                  setCity(nextCity);
                  setLat("");
                  setLng("");
                }
              }}
              className="rounded-md border border-neutral-300 px-3 py-2"
            >
              {CITIES.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1 text-sm">
            Diet
            <select
              value={diet}
              onChange={(e) =>
                setDiet(e.target.value as (typeof DIETS)[number])
              }
              className="rounded-md border border-neutral-300 px-3 py-2"
            >
              {DIETS.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label className="flex flex-col gap-1 text-sm">
          Allergens (comma-separated)
          <input
            type="text"
            placeholder="e.g. peanut, nuts, milk, fish"
            value={allergens}
            onChange={(e) => setAllergens(e.target.value)}
            className="rounded-md border border-neutral-300 px-3 py-2"
          />
        </label>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <label className="flex flex-col gap-1 text-sm">
            Budget (₹)
            <input
              type="number"
              min={1}
              required
              value={budget}
              onChange={(e) => setBudget(e.target.value)}
              className="rounded-md border border-neutral-300 px-3 py-2"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Latitude
            <input
              type="number"
              step="any"
              placeholder="Auto (city centre)"
              value={lat}
              onChange={(e) => setLat(e.target.value)}
              className="rounded-md border border-neutral-300 px-3 py-2"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Longitude
            <input
              type="number"
              step="any"
              placeholder="Auto (city centre)"
              value={lng}
              onChange={(e) => setLng(e.target.value)}
              className="rounded-md border border-neutral-300 px-3 py-2"
            />
          </label>
        </div>

        <label className="flex flex-col gap-1 text-sm">
          Delivery address
          <input
            type="text"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            className="rounded-md border border-neutral-300 px-3 py-2"
          />
        </label>

        {statusMessage ? (
          <p className="rounded-md border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800">
            {statusMessage}
          </p>
        ) : null}

        {error ? (
          <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        ) : null}

        <button
          type="submit"
          disabled={saving}
          className="self-start rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 disabled:opacity-60"
        >
          {saving ? "Saving..." : "Save profile"}
        </button>
      </form>
    </main>
  );
}
