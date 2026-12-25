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
  profileCompleted?: boolean;
}

export default function ProfilePage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [unauthorized, setUnauthorized] = useState(false);
  const [isSetupMode, setIsSetupMode] = useState(false);
  const [diet, setDiet] = useState<(typeof DIETS)[number] | "">("");
  const [allergens, setAllergens] = useState("");
  const [noAllergiesConfirmed, setNoAllergiesConfirmed] = useState(false);
  const [budget, setBudget] = useState("");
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
        const needsSetup = profile.profileCompleted === false;
        setIsSetupMode(needsSetup);
        setCity(profile.city);
        setLat(String(profile.lat));
        setLng(String(profile.lng));

        if (needsSetup) {
          // Do not pre-fill silent defaults on first-time setup.
          setDiet("");
          setAllergens("");
          setNoAllergiesConfirmed(false);
          setBudget("");
          setAddress("");
        } else {
          setDiet(profile.diet);
          setAllergens(profile.allergens.join(", "));
          setNoAllergiesConfirmed(profile.allergens.length === 0);
          setBudget(String(profile.budget));
          setAddress(profile.address);
        }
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

      if (!diet) {
        setError("Please select your diet.");
        return;
      }

      if (allergenList.length === 0 && !noAllergiesConfirmed) {
        setError(
          'Please enter your allergens or check "I have no food allergies".',
        );
        return;
      }

      const parsedBudget = Number(budget);
      if (!Number.isInteger(parsedBudget) || parsedBudget < 1) {
        setError("Please enter a valid default budget in rupees (whole number).");
        return;
      }

      if (!address.trim()) {
        setError("Please enter your delivery address.");
        return;
      }

      const payload: Record<string, unknown> = {
        diet,
        allergens: allergenList,
        budget: parsedBudget,
        city,
        address: address.trim(),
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
      setNoAllergiesConfirmed(data.allergens.length === 0);
      setLat(String(data.lat));
      setLng(String(data.lng));

      if (isSetupMode) {
        setIsSetupMode(false);
        router.push("/chat");
        router.refresh();
        return;
      }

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
          <h1 className="text-2xl font-semibold">
            {isSetupMode ? "Complete your profile" : "Profile"}
          </h1>
          <p className="text-sm text-neutral-600">
            {isSetupMode
              ? "Fill in your diet, allergies, default budget, and delivery address before ordering with Genie."
              : "Update your food preferences, default budget, and delivery address."}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {!isSetupMode ? (
            <Link
              href="/chat"
              className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-neutral-800"
            >
              Open Genie Chat
            </Link>
          ) : null}
          <button
            type="button"
            onClick={handleLogout}
            className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-sm hover:bg-neutral-100"
          >
            Log out
          </button>
        </div>
      </div>

      {isSetupMode ? (
        <div className="rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Required before ordering: there are no default diet or allergy
          assumptions. Please fill every field below to unlock Genie.
        </div>
      ) : null}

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
              required
              value={diet}
              onChange={(e) =>
                setDiet(e.target.value as (typeof DIETS)[number] | "")
              }
              className="rounded-md border border-neutral-300 px-3 py-2"
            >
              <option value="" disabled>
                Select your diet...
              </option>
              {DIETS.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="flex flex-col gap-2 text-sm">
          <label className="flex flex-col gap-1">
            Allergens (comma-separated)
            <input
              type="text"
              placeholder="e.g. peanut, nuts, milk, fish"
              value={allergens}
              disabled={noAllergiesConfirmed}
              onChange={(e) => {
                setAllergens(e.target.value);
                if (e.target.value.trim().length > 0) {
                  setNoAllergiesConfirmed(false);
                }
              }}
              className="rounded-md border border-neutral-300 px-3 py-2 disabled:bg-neutral-100"
            />
          </label>
          <label className="flex items-center gap-2 text-xs text-neutral-700">
            <input
              type="checkbox"
              checked={noAllergiesConfirmed}
              onChange={(e) => {
                setNoAllergiesConfirmed(e.target.checked);
                if (e.target.checked) {
                  setAllergens("");
                }
              }}
            />
            I have no food allergies
          </label>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <label className="flex flex-col gap-1 text-sm">
            Default budget (₹)
            <input
              type="number"
              min={1}
              step={1}
              required
              placeholder="e.g. 500"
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
            required
            placeholder="Flat, street, landmark, area"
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
          {saving
            ? "Saving..."
            : isSetupMode
              ? "Save & start ordering"
              : "Save profile"}
        </button>
      </form>
    </main>
  );
}
