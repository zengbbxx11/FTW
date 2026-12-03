-- Optional company-level information is independent of individual contacts.
ALTER TABLE crm_company_profiles ADD COLUMN details_json TEXT NOT NULL DEFAULT '{}'
    CHECK(json_valid(details_json) AND json_type(details_json)='object');
