-- HR&GA Workspace Migration v36
-- Fixes candidate upload reliability across /apply, /reholz/apply, /form, /reholz/form, and /disc,
-- aligns Storage bucket limits & case-insensitive RLS policies, adds missing submit_stage1_application_public RPC,
-- normalizes position matching in submit_candidate_application_public, and adds allowlisted public logging RPC.

-- 1. Storage bucket limits & MIME alignment (10 MB for both Stage 1 & Stage 2 CVs, 8 MB for KTP photos)
UPDATE storage.buckets
SET
  file_size_limit = 10485760,
  allowed_mime_types = ARRAY[
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ]
WHERE id = 'candidate-stage1-cv';

UPDATE storage.buckets
SET
  file_size_limit = 10485760,
  allowed_mime_types = ARRAY['application/pdf']
WHERE id = 'candidate-files';

UPDATE storage.buckets
SET
  file_size_limit = 8388608,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp']
WHERE id = 'candidate-identity';

-- 2. Storage RLS policy fixes: support both anon & authenticated sessions (e.g. admin testing on same browser)
-- and match extensions case-insensitively with strict UUID v4 path validation.
DROP POLICY IF EXISTS stage1_cv_public_upload ON storage.objects;
DROP POLICY IF EXISTS candidate_stage1_cv_public_insert ON storage.objects;
CREATE POLICY stage1_cv_public_upload
  ON storage.objects
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (
    bucket_id = 'candidate-stage1-cv'
    AND lower(name) ~ '^stage1-cv/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/cv\.(?:pdf|docx?)$'
  );

DROP POLICY IF EXISTS candidate_upload_cv_without_draft ON storage.objects;
CREATE POLICY candidate_upload_cv_without_draft
  ON storage.objects
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (
    bucket_id = 'candidate-files'
    AND lower(name) ~ '^candidate-cv/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/cv\.pdf$'
  );

DROP POLICY IF EXISTS candidate_upload_ktp_without_draft ON storage.objects;
CREATE POLICY candidate_upload_ktp_without_draft
  ON storage.objects
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (
    bucket_id = 'candidate-identity'
    AND lower(name) ~ '^candidate-identity/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/ktp\.jpg$'
  );

-- 3. Stage 1 table INSERT policy: allow both anon & authenticated callers with status = 'received'
DROP POLICY IF EXISTS stage1_public_submit ON public.candidate_stage1_applications;
CREATE POLICY stage1_public_submit
  ON public.candidate_stage1_applications
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (status = 'received');

-- 4. Create missing SECURITY DEFINER RPC submit_stage1_application_public referenced by /apply & /reholz/apply
CREATE OR REPLACE FUNCTION public.submit_stage1_application_public(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id uuid;
  v_position text;
  v_full_name text;
  v_city text;
  v_district text;
  v_whatsapp text;
  v_cv_path text;
  v_cv_filename text;
  v_source text;
  v_recommendation text;
  v_experience jsonb;
BEGIN
  IF jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'Payload lamaran Tahap 1 tidak valid.';
  END IF;
  IF octet_length(p_payload::text) > 131072 THEN
    RAISE EXCEPTION 'Ukuran data lamaran melebihi batas yang diizinkan.';
  END IF;

  v_position := nullif(btrim(COALESCE(p_payload ->> 'position', '')), '');
  v_full_name := nullif(btrim(COALESCE(p_payload ->> 'full_name', '')), '');
  v_city := nullif(btrim(COALESCE(p_payload ->> 'city', '')), '');
  v_district := COALESCE(btrim(COALESCE(p_payload ->> 'district', '')), '');
  v_whatsapp := nullif(btrim(COALESCE(p_payload ->> 'whatsapp', '')), '');
  v_cv_path := nullif(btrim(COALESCE(p_payload ->> 'cv_path', '')), '');
  v_cv_filename := COALESCE(nullif(left(btrim(COALESCE(p_payload ->> 'cv_filename', '')), 200), ''), 'cv.pdf');
  v_source := left(btrim(COALESCE(p_payload ->> 'source', '')), 120);
  v_recommendation := COALESCE(nullif(btrim(COALESCE(p_payload ->> 'recommendation', '')), ''), 'Belum Ditentukan');
  v_experience := CASE
    WHEN jsonb_typeof(p_payload -> 'experience_details') = 'object' THEN (p_payload -> 'experience_details')
    ELSE '{}'::jsonb
  END;

  IF v_position IS NULL THEN
    RAISE EXCEPTION 'Posisi yang dilamar wajib dipilih.';
  END IF;
  IF v_full_name IS NULL OR char_length(v_full_name) < 2 OR char_length(v_full_name) > 100 THEN
    RAISE EXCEPTION 'Nama lengkap wajib diisi (2-100 karakter).';
  END IF;
  IF v_city IS NULL THEN
    RAISE EXCEPTION 'Kabupaten / Kota tempat tinggal wajib dipilih.';
  END IF;
  IF v_whatsapp IS NULL THEN
    RAISE EXCEPTION 'Nomor WhatsApp aktif wajib diisi.';
  END IF;
  IF v_cv_path IS NULL
     OR lower(v_cv_path) !~ '^stage1-cv/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/cv\.(?:pdf|docx?)$'
     OR NOT EXISTS (
       SELECT 1 FROM storage.objects o
       WHERE o.bucket_id = 'candidate-stage1-cv' AND lower(o.name) = lower(v_cv_path)
     ) THEN
    RAISE EXCEPTION 'File CV belum tersimpan atau lokasi file tidak valid.';
  END IF;

  IF v_recommendation NOT IN ('Pending', 'Recommended', 'Not Recommended', 'Belum Ditentukan', 'Direkomendasikan', 'Tidak Direkomendasikan') THEN
    v_recommendation := 'Belum Ditentukan';
  END IF;

  INSERT INTO public.candidate_stage1_applications (
    position,
    full_name,
    city,
    district,
    whatsapp,
    experience_details,
    cv_path,
    cv_filename,
    status,
    recommendation,
    source
  )
  VALUES (
    v_position,
    v_full_name,
    v_city,
    v_district,
    v_whatsapp,
    v_experience,
    v_cv_path,
    v_cv_filename,
    'received',
    v_recommendation,
    v_source
  )
  RETURNING id INTO v_id;

  RETURN jsonb_build_object(
    'ok', true,
    'id', v_id,
    'status', 'received'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.submit_stage1_application_public(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_stage1_application_public(jsonb) TO anon, authenticated;

-- 5. Harden submit_candidate_application_public: normalize multi-space / case differences in position matching
-- and validate configured positions across application_positions, stage2_form_schema.positions, and job_vacancies_config.
CREATE OR REPLACE FUNCTION public.submit_candidate_application_public(p_data jsonb, p_cv_path text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id uuid;
  v_name text;
  v_nik text;
  v_position text;
  v_norm_position text;
  v_ktp_path text;
  v_data jsonb := p_data;
  v_positions jsonb;
  v_stage2_positions jsonb;
  v_vacancies jsonb;
  v_has_position_list boolean := false;
  v_index integer;
  v_start_month integer;
  v_start_year integer;
  v_end_month integer;
  v_end_year integer;
  v_duration integer;
  v_current boolean;
  v_months text[] := array[
    'Januari','Februari','Maret','April','Mei','Juni',
    'Juli','Agustus','September','Oktober','November','Desember'
  ];
BEGIN
  IF jsonb_typeof(p_data) <> 'object' THEN
    RAISE EXCEPTION 'Data lamaran tidak valid.';
  END IF;
  IF octet_length(p_data::text) > 262144 THEN
    RAISE EXCEPTION 'Ukuran data lamaran terlalu besar.';
  END IF;

  v_name := nullif(btrim(p_data->>'nama'), '');
  v_nik := regexp_replace(coalesce(p_data->>'nik',''), '[^0-9]', '', 'g');
  v_position := nullif(regexp_replace(btrim(coalesce(p_data->>'posisi', '')), '\s+', ' ', 'g'), '');
  v_norm_position := lower(coalesce(v_position, ''));
  v_ktp_path := p_data->>'ktp_path';

  IF v_name IS NULL OR char_length(v_name) < 2 OR char_length(v_name) > 100 THEN
    RAISE EXCEPTION 'Nama lengkap wajib diisi.';
  END IF;
  IF length(v_nik) <> 16 THEN
    RAISE EXCEPTION 'NIK harus terdiri dari 16 angka.';
  END IF;
  IF v_position IS NULL THEN
    RAISE EXCEPTION 'Posisi yang dilamar wajib dipilih.';
  END IF;

  SELECT value INTO v_positions FROM public.portal_settings WHERE key = 'application_positions' LIMIT 1;
  SELECT value -> 'positions' INTO v_stage2_positions FROM public.portal_settings WHERE key = 'stage2_form_schema' LIMIT 1;
  SELECT value INTO v_vacancies FROM public.portal_settings WHERE key = 'job_vacancies_config' LIMIT 1;

  v_has_position_list := (jsonb_typeof(v_positions) = 'array' AND jsonb_array_length(v_positions) > 0)
    OR (jsonb_typeof(v_stage2_positions) = 'array' AND jsonb_array_length(v_stage2_positions) > 0);

  IF v_has_position_list AND NOT (
    (jsonb_typeof(v_positions) = 'array' AND EXISTS (
      SELECT 1 FROM jsonb_array_elements_text(v_positions) p(value)
      WHERE lower(regexp_replace(btrim(p.value), '\s+', ' ', 'g')) = v_norm_position
    ))
    OR (jsonb_typeof(v_stage2_positions) = 'array' AND EXISTS (
      SELECT 1 FROM jsonb_array_elements_text(v_stage2_positions) p(value)
      WHERE lower(regexp_replace(btrim(p.value), '\s+', ' ', 'g')) = v_norm_position
    ))
    OR (jsonb_typeof(v_vacancies) = 'array' AND EXISTS (
      SELECT 1 FROM jsonb_array_elements(v_vacancies) v(item)
      WHERE lower(regexp_replace(btrim(coalesce(v.item->>'name', v.item->>'position', '')), '\s+', ' ', 'g')) = v_norm_position
    ))
  ) THEN
    RAISE EXCEPTION 'Posisi tidak tersedia. Muat ulang formulir dan pilih posisi dari daftar.';
  END IF;

  IF p_cv_path IS NULL
     OR lower(p_cv_path) !~ '^candidate-cv/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/cv[.]pdf$'
     OR NOT EXISTS (
       SELECT 1 FROM storage.objects o
       WHERE o.bucket_id = 'candidate-files' AND lower(o.name) = lower(p_cv_path)
     ) THEN
    RAISE EXCEPTION 'CV belum tersimpan atau lokasi file tidak valid.';
  END IF;

  IF v_ktp_path IS NULL
     OR lower(v_ktp_path) !~ '^candidate-identity/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/ktp[.]jpg$'
     OR NOT EXISTS (
       SELECT 1 FROM storage.objects o
       WHERE o.bucket_id = 'candidate-identity' AND lower(o.name) = lower(v_ktp_path)
     ) THEN
    RAISE EXCEPTION 'Foto KTP wajib diunggah dan tersimpan sebelum lamaran dikirim.';
  END IF;

  IF EXISTS(SELECT 1 FROM public.applicants a WHERE a.nik = v_nik) THEN
    RAISE EXCEPTION 'NIK ini sudah terdaftar. Periksa kembali data atau hubungi tim HR.';
  END IF;

  FOR v_index IN 1..3 LOOP
    v_start_month := array_position(v_months, v_data->>('kerja' || v_index || '_mulai_bulan'));
    v_start_year := nullif(v_data->>('kerja' || v_index || '_mulai_tahun'), '')::integer;
    v_current := lower(coalesce(v_data->>('kerja' || v_index || '_masih_bekerja'),'false')) IN ('true','1','yes');
    IF v_current THEN
      v_end_month := extract(month FROM current_date)::integer;
      v_end_year := extract(year FROM current_date)::integer;
      v_data := jsonb_set(v_data, array['kerja' || v_index || '_selesai_bulan'], to_jsonb(v_months[v_end_month]), true);
      v_data := jsonb_set(v_data, array['kerja' || v_index || '_selesai_tahun'], to_jsonb(v_end_year::text), true);
    ELSE
      v_end_month := array_position(v_months, v_data->>('kerja' || v_index || '_selesai_bulan'));
      v_end_year := nullif(v_data->>('kerja' || v_index || '_selesai_tahun'), '')::integer;
    END IF;
    IF v_start_month IS NOT NULL AND v_start_year IS NOT NULL
       AND v_end_month IS NOT NULL AND v_end_year IS NOT NULL THEN
      v_duration := (v_end_year - v_start_year) * 12 + (v_end_month - v_start_month) + 1;
      IF v_duration < 1 THEN
        RAISE EXCEPTION 'Periode pengalaman kerja ke-% harus berakhir setelah tanggal mulai.', v_index;
      END IF;
      v_data := jsonb_set(v_data, array['kerja' || v_index || '_durasi'], to_jsonb(v_duration), true);
    END IF;
  END LOOP;

  INSERT INTO public.applicants(
    full_name, nik, position, stage, application_data, cv_path, ktp_path
  )
  VALUES (
    v_name, v_nik, v_position,
    'application_submitted', v_data, p_cv_path, v_ktp_path
  )
  RETURNING id INTO v_id;

  RETURN jsonb_build_object(
    'application_id', v_id,
    'full_name', v_name,
    'stage', 'application_submitted'
  );
EXCEPTION
  WHEN unique_violation THEN
    RAISE EXCEPTION 'NIK ini sudah terdaftar. Periksa kembali data atau hubungi tim HR.';
END;
$$;

REVOKE ALL ON FUNCTION public.submit_candidate_application_public(jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_candidate_application_public(jsonb, text) TO anon, authenticated;

-- 6. Allowlisted public candidate portal activity logger (writes to workspace_activity_logs under module = 'recruitment')
CREATE OR REPLACE FUNCTION public.log_candidate_portal_event_rpc(
  p_portal text,
  p_action text,
  p_status text DEFAULT 'failed',
  p_summary text DEFAULT '',
  p_error_message text DEFAULT NULL,
  p_details jsonb DEFAULT '{}'::jsonb,
  p_candidate_name text DEFAULT NULL,
  p_target_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_portal text := lower(btrim(COALESCE(p_portal, '')));
  v_action text := lower(btrim(COALESCE(p_action, '')));
  v_status text;
  v_summary text;
  v_err text;
  v_name text;
  v_nik text;
  v_target text;
  v_clean_details jsonb;
  v_inserted_id uuid;
  v_created_at timestamptz;
BEGIN
  IF v_portal NOT IN ('apply', 'form', 'disc') THEN
    RAISE EXCEPTION 'Portal tidak valid' USING ERRCODE = '22023';
  END IF;

  IF v_action NOT IN (
    'upload_cv_failed',
    'upload_ktp_failed',
    'submit_failed',
    'config_load_failed',
    'disc_lookup_failed',
    'disc_submit_failed',
    'upload_cv_recovered',
    'submit_success'
  ) THEN
    RAISE EXCEPTION 'Aksi log portal tidak diizinkan' USING ERRCODE = '22023';
  END IF;

  v_status := CASE WHEN lower(btrim(COALESCE(p_status, 'failed'))) = 'success' THEN 'success' ELSE 'failed' END;
  v_summary := COALESCE(nullif(left(btrim(COALESCE(p_summary, '')), 400), ''), v_action);
  v_err := nullif(left(btrim(COALESCE(p_error_message, '')), 600), '');
  v_name := COALESCE(nullif(left(btrim(COALESCE(p_candidate_name, '')), 100), ''), 'Kandidat /' || v_portal);
  v_target := left(btrim(COALESCE(p_target_id, '')), 120);

  v_clean_details := CASE
    WHEN jsonb_typeof(p_details) = 'object'
      THEN p_details - 'password' - 'pin' - 'pin_encrypted' - 'token' - 'secret' - 'apikey' - 'authorization' - 'service_role_key' - 'ktp_foto'
    ELSE '{}'::jsonb
  END;
  IF octet_length(v_clean_details::text) > 4096 THEN
    v_clean_details := jsonb_build_object(
      'truncated', true,
      'portal', v_portal,
      'brand', COALESCE(v_clean_details ->> 'brand', '')
    );
  END IF;
  v_nik := left(regexp_replace(COALESCE(v_clean_details ->> 'nik', ''), '[^0-9]', '', 'g'), 16);

  INSERT INTO public.workspace_activity_logs (
    actor_auth_id,
    actor_username,
    actor_nik,
    actor_name,
    module,
    action,
    status,
    target_type,
    target_id,
    summary,
    error_message,
    details
  )
  VALUES (
    NULL,
    '/' || v_portal,
    COALESCE(v_nik, ''),
    v_name,
    'recruitment',
    v_portal || '_' || v_action,
    v_status,
    'candidate_portal_' || v_portal,
    v_target,
    v_summary,
    v_err,
    v_clean_details
  )
  RETURNING id, created_at INTO v_inserted_id, v_created_at;

  RETURN jsonb_build_object(
    'ok', true,
    'id', v_inserted_id,
    'created_at', v_created_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.log_candidate_portal_event_rpc(text, text, text, text, text, jsonb, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.log_candidate_portal_event_rpc(text, text, text, text, text, jsonb, text, text) TO anon, authenticated;

ANALYZE public.candidate_stage1_applications;
ANALYZE public.applicants;
ANALYZE public.workspace_activity_logs;
