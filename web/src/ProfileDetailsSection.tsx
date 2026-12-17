import { useEffect, useState } from "react";
import type { FormEvent } from "react";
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

const inclusionRows = [
  {
    key: "email",
    label: "Contact email",
    cvKey: "includeEmailOnCv",
    letterKey: "includeEmailOnCoverLetter",
  },
  {
    key: "phone",
    label: "Phone",
    cvKey: "includePhoneOnCv",
    letterKey: "includePhoneOnCoverLetter",
  },
  {
    key: "city",
    label: "City",
    cvKey: "includeCityOnCv",
    letterKey: "includeCityOnCoverLetter",
  },
  {
    key: "country",
    label: "Country",
    cvKey: "includeCountryOnCv",
    letterKey: "includeCountryOnCoverLetter",
  },
  {
    key: "streetAddress",
    label: "Street address",
    cvKey: "includeStreetAddressOnCv",
    letterKey: "includeStreetAddressOnCoverLetter",
  },
] as const;

export function ProfileDetailsSection({
  profile,
  busy,
  onProfileSaved,
  onSessionExpired,
}: ProfileDetailsSectionProps) {
  const [draft, setDraft] = useState<ProfileDetailsDraft>(() => toDetailsDraft(profile));
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<ProfileDetailsField, string>>>({});
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [statusError, setStatusError] = useState(false);

  useEffect(() => {
    setDraft(toDetailsDraft(profile));
    setFieldErrors({});
  }, [profile]);

  function updateTextField(field: ProfileDetailsField, value: string) {
    setDraft((current) => ({ ...current, [field]: value }));
    if (fieldErrors[field]) {
      setFieldErrors((current) => ({ ...current, [field]: undefined }));
    }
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
    setStatusMessage("Saving application details…");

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
    <section
      id="profile-details-section"
      className="profile-section"
      aria-labelledby="profile-details-heading"
    >
      <div className="profile-section-header">
        <div>
          <h3 id="profile-details-heading">Application &amp; contact details</h3>
          <p className="section-subtitle">
            Choose your application name, summary, contact details, and what appears on CVs and cover letters.
          </p>
        </div>
      </div>

      <form className="profile-form" noValidate onSubmit={(event) => void handleSubmit(event)}>
        <div className="field-grid">
          <div className="field">
            <label htmlFor="profile-display-name">Application name</label>
            <input
              id="profile-display-name"
              name="displayName"
              value={draft.displayName}
              aria-invalid={fieldErrors.displayName ? "true" : undefined}
              aria-describedby={fieldErrors.displayName ? "profile-display-name-error" : undefined}
              onChange={(event) => updateTextField("displayName", event.target.value)}
            />
            {fieldErrors.displayName && (
              <p id="profile-display-name-error" className="field-error" role="alert">
                {fieldErrors.displayName}
              </p>
            )}
          </div>

          <div className="field">
            <label htmlFor="profile-headline">Professional headline (optional)</label>
            <input
              id="profile-headline"
              name="headline"
              value={draft.headline}
              aria-invalid={fieldErrors.headline ? "true" : undefined}
              aria-describedby={fieldErrors.headline ? "profile-headline-error" : undefined}
              onChange={(event) => updateTextField("headline", event.target.value)}
            />
            {fieldErrors.headline && (
              <p id="profile-headline-error" className="field-error" role="alert">
                {fieldErrors.headline}
              </p>
            )}
          </div>
        </div>

        <div className="field">
          <label htmlFor="profile-introduction">Short introduction (optional)</label>
          <textarea
            id="profile-introduction"
            name="introduction"
            rows={3}
            value={draft.introduction}
            aria-invalid={fieldErrors.introduction ? "true" : undefined}
            aria-describedby={fieldErrors.introduction ? "profile-introduction-error" : undefined}
            onChange={(event) => updateTextField("introduction", event.target.value)}
          />
          {fieldErrors.introduction && (
            <p id="profile-introduction-error" className="field-error" role="alert">
              {fieldErrors.introduction}
            </p>
          )}
        </div>

        <div className="field-grid">
          <div className="field">
            <label htmlFor="profile-contact-email">Application contact email (optional)</label>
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
            />
            <p id="profile-contact-email-hint" className="field-hint">
              Used on CVs and cover letters only; kept separate from your account sign-in email.
            </p>
            {fieldErrors.contactEmail && (
              <p id="profile-contact-email-error" className="field-error" role="alert">
                {fieldErrors.contactEmail}
              </p>
            )}
          </div>

          <div className="field">
            <label htmlFor="profile-phone">Phone number (optional)</label>
            <input
              id="profile-phone"
              name="phone"
              type="tel"
              inputMode="tel"
              value={draft.phone}
              aria-invalid={fieldErrors.phone ? "true" : undefined}
              aria-describedby={fieldErrors.phone ? "profile-phone-error" : undefined}
              onChange={(event) => updateTextField("phone", event.target.value)}
            />
            {fieldErrors.phone && (
              <p id="profile-phone-error" className="field-error" role="alert">
                {fieldErrors.phone}
              </p>
            )}
          </div>

          <div className="field">
            <label htmlFor="profile-city">City (optional)</label>
            <input
              id="profile-city"
              name="city"
              value={draft.city}
              aria-invalid={fieldErrors.city ? "true" : undefined}
              aria-describedby={fieldErrors.city ? "profile-city-error" : undefined}
              onChange={(event) => updateTextField("city", event.target.value)}
            />
            {fieldErrors.city && (
              <p id="profile-city-error" className="field-error" role="alert">
                {fieldErrors.city}
              </p>
            )}
          </div>

          <div className="field">
            <label htmlFor="profile-country">Country (optional)</label>
            <input
              id="profile-country"
              name="country"
              value={draft.country}
              aria-invalid={fieldErrors.country ? "true" : undefined}
              aria-describedby={fieldErrors.country ? "profile-country-error" : undefined}
              onChange={(event) => updateTextField("country", event.target.value)}
            />
            {fieldErrors.country && (
              <p id="profile-country-error" className="field-error" role="alert">
                {fieldErrors.country}
              </p>
            )}
          </div>
        </div>

        <div className="field">
          <label htmlFor="profile-street-address">Street address (optional)</label>
          <input
            id="profile-street-address"
            name="streetAddress"
            value={draft.streetAddress}
            aria-invalid={fieldErrors.streetAddress ? "true" : undefined}
            aria-describedby={fieldErrors.streetAddress ? "profile-street-address-error" : undefined}
            onChange={(event) => updateTextField("streetAddress", event.target.value)}
          />
          {fieldErrors.streetAddress && (
            <p id="profile-street-address-error" className="field-error" role="alert">
              {fieldErrors.streetAddress}
            </p>
          )}
        </div>

        <fieldset className="toggle-fieldset">
          <legend>Include on generated documents</legend>
          <p className="field-hint">
            City and country are included by default; street address is excluded unless selected.
          </p>
          <table className="toggle-table">
            <thead>
              <tr>
                <th scope="col">Detail</th>
                <th scope="col">Include on CV</th>
                <th scope="col">Include on cover letter</th>
              </tr>
            </thead>
            <tbody>
              {inclusionRows.map((row) => (
                <tr key={row.key}>
                  <th scope="row">{row.label}</th>
                  <td>
                    <label className="checkbox-cell">
                      <input
                        type="checkbox"
                        checked={draft[row.cvKey]}
                        onChange={(event) =>
                          setDraft((current) => ({
                            ...current,
                            [row.cvKey]: event.target.checked,
                          }))
                        }
                      />
                      <span>CV</span>
                    </label>
                  </td>
                  <td>
                    <label className="checkbox-cell">
                      <input
                        type="checkbox"
                        checked={draft[row.letterKey]}
                        onChange={(event) =>
                          setDraft((current) => ({
                            ...current,
                            [row.letterKey]: event.target.checked,
                          }))
                        }
                      />
                      <span>Cover letter</span>
                    </label>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </fieldset>

        <div className="form-actions">
          <button type="submit" className="primary-button" disabled={saving || busy}>
            {saving ? "Saving…" : "Save application details"}
          </button>
          <p
            role="status"
            aria-live="polite"
            className={statusError ? "status-message status-error" : "status-message"}
          >
            {statusMessage}
          </p>
        </div>
      </form>
    </section>
  );
}
