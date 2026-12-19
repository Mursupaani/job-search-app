import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { RotateCcw } from "lucide-react";
import { AlertBanner } from "./components/ui/AlertBanner.tsx";
import { Badge } from "./components/ui/Badge.tsx";
import { Button } from "./components/ui/Button.tsx";
import { Field, inputClassName } from "./components/ui/Field.tsx";
import { TogglePill } from "./components/ui/TogglePill.tsx";
import {
  validateProfileDetailsDraft,
  type CareerProfile,
  type ProfileDetailsDraft,
  type ProfileDetailsField,
} from "./profile.ts";
import { saveProfile } from "./profile-api.ts";

interface ProfileDetailsSectionProps {
  profile: CareerProfile;
  busy: boolean;
  onProfileSaved: (profile: CareerProfile) => void;
  onSessionExpired: () => void;
}

function toDetailsDraft(profile: CareerProfile): ProfileDetailsDraft {
  return {
    displayName: profile.displayName,
    headline: profile.headline ?? "",
    introduction: profile.introduction ?? "",
    contactEmail: profile.contactEmail ?? "",
    phone: profile.phone ?? "",
    city: profile.city ?? "",
    country: profile.country ?? "",
    streetAddress: profile.streetAddress ?? "",
    includeEmailOnCv: profile.includeEmailOnCv,
    includeEmailOnCoverLetter: profile.includeEmailOnCoverLetter,
    includePhoneOnCv: profile.includePhoneOnCv,
    includePhoneOnCoverLetter: profile.includePhoneOnCoverLetter,
    includeCityOnCv: profile.includeCityOnCv,
    includeCityOnCoverLetter: profile.includeCityOnCoverLetter,
    includeCountryOnCv: profile.includeCountryOnCv,
    includeCountryOnCoverLetter: profile.includeCountryOnCoverLetter,
    includeStreetAddressOnCv: profile.includeStreetAddressOnCv,
    includeStreetAddressOnCoverLetter: profile.includeStreetAddressOnCoverLetter,
  };
}

function joinDescribedBy(...ids: Array<string | undefined>): string | undefined {
  const present = ids.filter((id): id is string => Boolean(id));
  return present.length > 0 ? present.join(" ") : undefined;
}

function draftsEqual(a: ProfileDetailsDraft, b: ProfileDetailsDraft): boolean {
  const keys = Object.keys(a) as Array<keyof ProfileDetailsDraft>;
  return keys.every((key) => a[key] === b[key]);
}

export function ProfileDetailsSection({
  profile,
  busy,
  onProfileSaved,
  onSessionExpired,
}: ProfileDetailsSectionProps) {
  const baseline = useMemo(() => toDetailsDraft(profile), [profile]);
  const [draft, setDraft] = useState<ProfileDetailsDraft>(baseline);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<ProfileDetailsField, string>>>({});
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [statusError, setStatusError] = useState(false);

  useEffect(() => {
    setDraft(baseline);
    setFieldErrors({});
  }, [baseline]);

  const isDirty = !draftsEqual(draft, baseline);

  function updateTextField(field: ProfileDetailsField, value: string) {
    setDraft((current) => ({ ...current, [field]: value }));
    if (fieldErrors[field]) {
      setFieldErrors((current) => ({ ...current, [field]: undefined }));
    }
  }

  function handleReset() {
    setDraft(baseline);
    setFieldErrors({});
    setStatusMessage("");
    setStatusError(false);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validation = validateProfileDetailsDraft(draft);
    if (!validation.ok) {
      setFieldErrors(validation.fieldErrors);
      setStatusError(true);
      setStatusMessage(validation.error);
      return;
    }

    setFieldErrors({});
    setSaving(true);
    setStatusError(false);
    setStatusMessage("");

    try {
      const result = await saveProfile(validation.value);
      if (result.status === "unauthenticated") {
        onSessionExpired();
        return;
      }
      if (result.status === "validation-error") {
        setStatusError(true);
        setStatusMessage(result.message);
        return;
      }
      onProfileSaved(result.profile);
      setStatusError(false);
      setStatusMessage("Application details saved.");
    } catch {
      setStatusError(true);
      setStatusMessage("Could not save application details.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      id="profile-details-section"
      className="space-y-5"
      noValidate
      onSubmit={(event) => void handleSubmit(event)}
    >
      {statusMessage !== "" && (
        <AlertBanner variant={statusError ? "error" : "success"}>{statusMessage}</AlertBanner>
      )}

      {/* Identity & Summary Card */}
      <section
        aria-labelledby="profile-identity-heading"
        className="rounded-xl border border-border-subtle bg-surface-card p-5 shadow-xs sm:p-6"
      >
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 id="profile-identity-heading" className="text-base font-semibold text-ink-primary">
              Identity &amp; summary
            </h3>
            <p className="mt-0.5 text-xs text-ink-secondary">
              How your name and introduction appear at the top of tailored applications.
            </p>
          </div>
          {isDirty && <Badge variant="warning">Unsaved changes</Badge>}
        </div>

        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              htmlFor="profile-display-name"
              label="Application name"
              error={fieldErrors.displayName}
              errorId="profile-display-name-error"
            >
              <input
                id="profile-display-name"
                name="displayName"
                value={draft.displayName}
                aria-invalid={fieldErrors.displayName ? "true" : undefined}
                aria-describedby={fieldErrors.displayName ? "profile-display-name-error" : undefined}
                onChange={(event) => updateTextField("displayName", event.target.value)}
                className={inputClassName(Boolean(fieldErrors.displayName))}
              />
            </Field>

            <Field
              htmlFor="profile-headline"
              label="Professional headline (optional)"
              error={fieldErrors.headline}
              errorId="profile-headline-error"
            >
              <input
                id="profile-headline"
                name="headline"
                placeholder="e.g. Full-stack software engineer"
                value={draft.headline}
                aria-invalid={fieldErrors.headline ? "true" : undefined}
                aria-describedby={fieldErrors.headline ? "profile-headline-error" : undefined}
                onChange={(event) => updateTextField("headline", event.target.value)}
                className={inputClassName(Boolean(fieldErrors.headline))}
              />
            </Field>
          </div>

          <Field
            htmlFor="profile-introduction"
            label="Short introduction (optional)"
            error={fieldErrors.introduction}
            errorId="profile-introduction-error"
          >
            <textarea
              id="profile-introduction"
              name="introduction"
              rows={3}
              value={draft.introduction}
              aria-invalid={fieldErrors.introduction ? "true" : undefined}
              aria-describedby={fieldErrors.introduction ? "profile-introduction-error" : undefined}
              onChange={(event) => updateTextField("introduction", event.target.value)}
              className={inputClassName(Boolean(fieldErrors.introduction), "resize-y")}
            />
          </Field>
        </div>
      </section>

      {/* Contact & Location with Inline Inclusion Toggles */}
      <section
        aria-labelledby="profile-contact-heading"
        className="rounded-xl border border-border-subtle bg-surface-card p-5 shadow-xs sm:p-6"
      >
        <div className="mb-4">
          <h3 id="profile-contact-heading" className="text-base font-semibold text-ink-primary">
            Contact &amp; location
          </h3>
          <p className="mt-0.5 text-xs text-ink-secondary">
            Toggle which details appear on CVs and cover letters. City and country default on; street address defaults off.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            htmlFor="profile-contact-email"
            label="Application contact email"
            hint="Used on documents only; kept separate from your sign-in email."
            hintId="profile-contact-email-hint"
            error={fieldErrors.contactEmail}
            errorId="profile-contact-email-error"
            headerRight={
              <div className="flex items-center gap-1.5" role="group" aria-label="Contact email document visibility">
                <TogglePill
                  label="CV"
                  checked={draft.includeEmailOnCv}
                  ariaLabel="Include contact email on CV"
                  onChange={(checked) =>
                    setDraft((current) => ({ ...current, includeEmailOnCv: checked }))
                  }
                />
                <TogglePill
                  label="Cover letter"
                  checked={draft.includeEmailOnCoverLetter}
                  ariaLabel="Include contact email on cover letter"
                  onChange={(checked) =>
                    setDraft((current) => ({ ...current, includeEmailOnCoverLetter: checked }))
                  }
                />
              </div>
            }
          >
            <input
              id="profile-contact-email"
              name="contactEmail"
              type="email"
              inputMode="email"
              value={draft.contactEmail}
              aria-invalid={fieldErrors.contactEmail ? "true" : undefined}
              aria-describedby={joinDescribedBy(
                "profile-contact-email-hint",
                fieldErrors.contactEmail ? "profile-contact-email-error" : undefined,
              )}
              onChange={(event) => updateTextField("contactEmail", event.target.value)}
              className={inputClassName(Boolean(fieldErrors.contactEmail))}
            />
          </Field>

          <Field
            htmlFor="profile-phone"
            label="Phone number"
            error={fieldErrors.phone}
            errorId="profile-phone-error"
            headerRight={
              <div className="flex items-center gap-1.5" role="group" aria-label="Phone document visibility">
                <TogglePill
                  label="CV"
                  checked={draft.includePhoneOnCv}
                  ariaLabel="Include phone on CV"
                  onChange={(checked) =>
                    setDraft((current) => ({ ...current, includePhoneOnCv: checked }))
                  }
                />
                <TogglePill
                  label="Cover letter"
                  checked={draft.includePhoneOnCoverLetter}
                  ariaLabel="Include phone on cover letter"
                  onChange={(checked) =>
                    setDraft((current) => ({ ...current, includePhoneOnCoverLetter: checked }))
                  }
                />
              </div>
            }
          >
            <input
              id="profile-phone"
              name="phone"
              type="tel"
              inputMode="tel"
              value={draft.phone}
              aria-invalid={fieldErrors.phone ? "true" : undefined}
              aria-describedby={fieldErrors.phone ? "profile-phone-error" : undefined}
              onChange={(event) => updateTextField("phone", event.target.value)}
              className={inputClassName(Boolean(fieldErrors.phone))}
            />
          </Field>

          <Field
            htmlFor="profile-city"
            label="City"
            error={fieldErrors.city}
            errorId="profile-city-error"
            headerRight={
              <div className="flex items-center gap-1.5" role="group" aria-label="City document visibility">
                <TogglePill
                  label="CV"
                  checked={draft.includeCityOnCv}
                  ariaLabel="Include city on CV"
                  onChange={(checked) =>
                    setDraft((current) => ({ ...current, includeCityOnCv: checked }))
                  }
                />
                <TogglePill
                  label="Cover letter"
                  checked={draft.includeCityOnCoverLetter}
                  ariaLabel="Include city on cover letter"
                  onChange={(checked) =>
                    setDraft((current) => ({ ...current, includeCityOnCoverLetter: checked }))
                  }
                />
              </div>
            }
          >
            <input
              id="profile-city"
              name="city"
              value={draft.city}
              aria-invalid={fieldErrors.city ? "true" : undefined}
              aria-describedby={fieldErrors.city ? "profile-city-error" : undefined}
              onChange={(event) => updateTextField("city", event.target.value)}
              className={inputClassName(Boolean(fieldErrors.city))}
            />
          </Field>

          <Field
            htmlFor="profile-country"
            label="Country"
            error={fieldErrors.country}
            errorId="profile-country-error"
            headerRight={
              <div className="flex items-center gap-1.5" role="group" aria-label="Country document visibility">
                <TogglePill
                  label="CV"
                  checked={draft.includeCountryOnCv}
                  ariaLabel="Include country on CV"
                  onChange={(checked) =>
                    setDraft((current) => ({ ...current, includeCountryOnCv: checked }))
                  }
                />
                <TogglePill
                  label="Cover letter"
                  checked={draft.includeCountryOnCoverLetter}
                  ariaLabel="Include country on cover letter"
                  onChange={(checked) =>
                    setDraft((current) => ({ ...current, includeCountryOnCoverLetter: checked }))
                  }
                />
              </div>
            }
          >
            <input
              id="profile-country"
              name="country"
              value={draft.country}
              aria-invalid={fieldErrors.country ? "true" : undefined}
              aria-describedby={fieldErrors.country ? "profile-country-error" : undefined}
              onChange={(event) => updateTextField("country", event.target.value)}
              className={inputClassName(Boolean(fieldErrors.country))}
            />
          </Field>

          <Field
            htmlFor="profile-street-address"
            label="Street address"
            className="sm:col-span-2"
            error={fieldErrors.streetAddress}
            errorId="profile-street-address-error"
            headerRight={
              <div className="flex items-center gap-1.5" role="group" aria-label="Street address document visibility">
                <TogglePill
                  label="CV"
                  checked={draft.includeStreetAddressOnCv}
                  ariaLabel="Include street address on CV"
                  onChange={(checked) =>
                    setDraft((current) => ({ ...current, includeStreetAddressOnCv: checked }))
                  }
                />
                <TogglePill
                  label="Cover letter"
                  checked={draft.includeStreetAddressOnCoverLetter}
                  ariaLabel="Include street address on cover letter"
                  onChange={(checked) =>
                    setDraft((current) => ({
                      ...current,
                      includeStreetAddressOnCoverLetter: checked,
                    }))
                  }
                />
              </div>
            }
          >
            <input
              id="profile-street-address"
              name="streetAddress"
              value={draft.streetAddress}
              aria-invalid={fieldErrors.streetAddress ? "true" : undefined}
              aria-describedby={fieldErrors.streetAddress ? "profile-street-address-error" : undefined}
              onChange={(event) => updateTextField("streetAddress", event.target.value)}
              className={inputClassName(Boolean(fieldErrors.streetAddress))}
            />
          </Field>
        </div>
      </section>

      {/* Save bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-subtle bg-surface-card px-5 py-3.5 shadow-xs">
        <div className="flex items-center gap-2 text-xs text-ink-secondary">
          {isDirty ? (
            <>
              <span className="h-2 w-2 rounded-full bg-warning" aria-hidden="true" />
              <span>You have unsaved changes.</span>
            </>
          ) : (
            <span>All application details are up to date.</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {isDirty && (
            <Button variant="ghost" size="sm" disabled={saving || busy} onClick={handleReset}>
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Reset
            </Button>
          )}
          <Button type="submit" variant="primary" loading={saving} disabled={busy}>
            {saving ? "Saving…" : "Save application details"}
          </Button>
        </div>
      </div>
    </form>
  );
}
