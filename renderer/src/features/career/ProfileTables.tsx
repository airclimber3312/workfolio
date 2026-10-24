import type { CareerProfile } from "../../../../shared/career";
export function EmploymentTables({
  profile,
  onChange,
}: {
  profile: CareerProfile;
  onChange: <K extends keyof CareerProfile>(
    key: K,
    value: CareerProfile[K],
  ) => void;
}) {
  return (
    <>
      <div className="career-table-heading">
        <h3>Employment history</h3>
        <button
          type="button"
          onClick={() =>
            onChange("employment", [
              ...profile.employment,
              {
                id: crypto.randomUUID(),
                company: "",
                role: "",
                dates: "",
                location: "",
                details: "",
              },
            ])
          }
        >
          Add company / role
        </button>
      </div>
      <div className="career-grid-scroll">
        <table className="career-profile-table">
          <thead>
            <tr>
              {[
                "Company",
                "Role",
                "Dates",
                "Project name",
                "Location",
                "Verified responsibilities / achievements",
                "",
              ].map((s, i) => (
                <th key={i}>{s}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {profile.employment.map((row, i) => (
              <tr key={row.id}>
                {(
                  [
                    "company",
                    "role",
                    "dates",
                    "projectName",
                    "location",
                    "details",
                  ] as const
                ).map((key) => (
                  <td key={key}>
                    {key === "details" ? (
                      <textarea
                        aria-label={"Achievements " + (i + 1)}
                        rows={2}
                        value={row[key] || ""}
                        onChange={(e) =>
                          onChange(
                            "employment",
                            profile.employment.map((r) =>
                              r.id === row.id
                                ? { ...r, [key]: e.target.value }
                                : r,
                            ),
                          )
                        }
                      />
                    ) : (
                      <input
                        aria-label={key + " " + (i + 1)}
                        value={row[key] || ""}
                        onChange={(e) =>
                          onChange(
                            "employment",
                            profile.employment.map((r) =>
                              r.id === row.id
                                ? { ...r, [key]: e.target.value }
                                : r,
                            ),
                          )
                        }
                      />
                    )}
                  </td>
                ))}
                <td>
                  <button
                    type="button"
                    aria-label={"Remove employment " + (i + 1)}
                    onClick={() =>
                      onChange(
                        "employment",
                        profile.employment.filter((r) => r.id !== row.id),
                      )
                    }
                  >
                    ×
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <small>
        The template repeats all entered roles. It does not assume a fixed
        number of companies.
      </small>
      <div className="career-table-heading">
        <h3>Education</h3>
        <button
          type="button"
          onClick={() =>
            onChange("educationRecords", [
              ...profile.educationRecords,
              {
                id: crypto.randomUUID(),
                school: "",
                degree: "",
                discipline: "",
                dates: "",
              },
            ])
          }
        >
          Add education
        </button>
      </div>
      <div className="career-grid-scroll">
        <table className="career-profile-table">
          <thead>
            <tr>
              {["School", "Degree", "Discipline", "Dates", ""].map((s, i) => (
                <th key={i}>{s}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {profile.educationRecords.map((row, i) => (
              <tr key={row.id}>
                {(["school", "degree", "discipline", "dates"] as const).map(
                  (key) => (
                    <td key={key}>
                      <input
                        aria-label={"Education " + key + " " + (i + 1)}
                        value={row[key] || ""}
                        onChange={(e) =>
                          onChange(
                            "educationRecords",
                            profile.educationRecords.map((r) =>
                              r.id === row.id
                                ? { ...r, [key]: e.target.value }
                                : r,
                            ),
                          )
                        }
                      />
                    </td>
                  ),
                )}
                <td>
                  <button
                    type="button"
                    onClick={() =>
                      onChange(
                        "educationRecords",
                        profile.educationRecords.filter((r) => r.id !== row.id),
                      )
                    }
                  >
                    ×
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
export function BlacklistTables({
  profile,
  globalCompanies,
  onGlobal,
  onChange,
}: {
  profile: CareerProfile;
  globalCompanies: string[];
  onGlobal: (names: string[]) => void;
  onChange: (items: CareerProfile["blacklist"]) => void;
}) {
  return (
    <>
      <div className="career-grid-scroll">
        <table className="career-profile-table">
          <thead>
            <tr>
              <th>Global blacklist</th>
              <th>Profile blacklist</th>
              <th>Temporary blacklist</th>
              <th>Expires</th>
            </tr>
          </thead>
          <tbody>
            {Array.from(
              {
                length: Math.max(
                  globalCompanies.length,
                  profile.blacklist.filter(
                    (b) => b.scope !== "temporary" && !b.until,
                  ).length,
                  profile.blacklist.filter(
                    (b) => b.scope === "temporary" || b.until,
                  ).length,
                  1,
                ),
              },
              (_, i) => {
                const specific = profile.blacklist.filter(
                    (b) => b.scope !== "temporary" && !b.until,
                  ),
                  temp = profile.blacklist.filter(
                    (b) => b.scope === "temporary" || b.until,
                  ),
                  update = (
                    scope: "profile" | "temporary",
                    field: "company" | "until",
                    value: string,
                  ) => {
                    const rows = scope === "profile" ? specific : temp,
                      others = scope === "profile" ? temp : specific,
                      next = [...rows];
                    next[i] = {
                      ...(next[i] || {
                        company: "",
                        until: "",
                        reason: "",
                        scope,
                      }),
                      [field]: value,
                    };
                    onChange([...others, ...next]);
                  };
                return (
                  <tr key={i}>
                    <td>
                      <input
                        aria-label={"Global blacklist " + (i + 1)}
                        value={globalCompanies[i] || ""}
                        onChange={(e) => {
                          const next = [...globalCompanies];
                          next[i] = e.target.value;
                          onGlobal(next);
                        }}
                      />
                    </td>
                    <td>
                      <input
                        aria-label={"Profile blacklist " + (i + 1)}
                        value={specific[i]?.company || ""}
                        onChange={(e) =>
                          update("profile", "company", e.target.value)
                        }
                      />
                    </td>
                    <td>
                      <input
                        aria-label={"Temporary blacklist " + (i + 1)}
                        value={temp[i]?.company || ""}
                        onChange={(e) =>
                          update("temporary", "company", e.target.value)
                        }
                      />
                    </td>
                    <td>
                      <input
                        type="date"
                        value={temp[i]?.until || ""}
                        onChange={(e) =>
                          update("temporary", "until", e.target.value)
                        }
                      />
                    </td>
                  </tr>
                );
              },
            )}
          </tbody>
        </table>
      </div>
      <button type="button" onClick={() => onGlobal([...globalCompanies, ""])}>
        Add blacklist row
      </button>
      <small>
        Global companies apply to every profile. Clear a company cell to remove
        it when saving.
      </small>
    </>
  );
}
