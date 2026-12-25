-- Phase 65: Update ONLY purchase_unit_price for ATK Material Management items.
-- Leaves all other columns (item_code, item_name, unit, opening_stock, current_stock,
-- min_stock, is_active) and all non-price metadata fields untouched.
-- BUKU SURAT JALAN is intentionally omitted because its price was left blank.

BEGIN;

WITH price_list (norm_name, new_price) AS (
  VALUES
    ('AMPLOP COKLAT UKURAN A3', 69000),
    ('AMPLOP PUTIH PANJANG PAPERLINE NO 90', 25000),
    ('AMPLOP PUTIH POLOS MERK PAPERLINE NO 104', 17000),
    ('BANTALAN STAMPLE KECIL NO. 0', 10000),
    ('BANTALAN STAMPLE KECIL NO. 00', 8000),
    ('BANTALAN STAMPLE KECIL NO. 1', 12500),
    ('BINDER CLIP 105', 3000),
    ('BINDER CLIP 107', 4000),
    ('BINDER CLIP 111', 5500),
    ('BINDER CLIP 155', 10000),
    ('BINDER CLIP 200', 14000),
    ('BINDER CLIP 260', 18000),
    ('BINDER CLIP 280', 28000),
    ('BOLPOINT 4 WARNA', 7500),
    ('BOLPOINT BIRU', 20000),
    ('BOLPOINT DUDUK', 9000),
    ('BOLPOINT HITAM', 18000),
    ('BOLPOINT MERAH', 18000),
    ('BOX FILE KERANJANG', 19000),
    ('BUKU FOLIO 100', 18000),
    ('BUKU FOLIO A5 200', 9000),
    ('BUKU FOLIO F4 200', 34000),
    ('BUKU KECIL ISI 38', 3500),
    ('BUKU KECIL ISI 58', 5000),
    ('CLIPBOARD PAPAN (PLASTIK)', 19000),
    ('CUTTER BESAR', 17000),
    ('CUTTER KECIL', 8000),
    ('DISPLAY BOOK WARNA HIJAU', 17500),
    ('DOUBLETAPE 12 MM', 3000),
    ('DOUBLETAPE 24 MM', 6000),
    ('DOUBLETAPE FOAM 24 MM', 17500),
    ('GUNTING BESAR', 12000),
    ('GUNTING SEDANG', 8500),
    ('ISI CUTTER BESAR', 5000),
    ('ISI CUTTER KECIL', 3500),
    ('ISI STAPLES BESAR MAX', 6000),
    ('ISI STAPLES KECIL MAX', 3000),
    ('ISOLASI BENING 12 MM', 3000),
    ('ISOLASI BENING 24 MM', 6000),
    ('ISOLASI BENING 48 MM', 12000),
    ('ISOLASI KERTAS 24 MM', 7000),
    ('KALKULATOR', 85000),
    ('KERTAS BUFALLO', 28000),
    ('KERTAS BURAM', 27500),
    ('KERTAS HVS A3 70GRAM', 97000),
    ('KERTAS HVS A4 70GRAM', 42000),
    ('KERTAS HVS FOLIO 70GRAM', 47000),
    ('KERTAS HVS WARNA MERAH', 72500),
    ('KERTAS KARBON DAITO', 65000),
    ('KWITANSI', 5000),
    ('LEM CAIR POVINAL', 4500),
    ('LEM STICK', 3500),
    ('MAP BUSINES FILE', 2750),
    ('MAP L MIKA', 2000),
    ('MAP ZIPPER', 15000),
    ('MOUSE PAD', 17500),
    ('NOTA BESAR 160*120 - 1 PLY', 60000),
    ('NOTA KECIL 108*155', 35000),
    ('NOTA KONTAN 160*120 - 2PLY', 85000),
    ('ODNER UK. 1/2 FOLIO', 19000),
    ('ODNER UK. FOLIO', 19000),
    ('PAPER CLIP NO 1', 3500),
    ('PAPER CLIP NO 3', 2000),
    ('PAPER CLIP NO 5', 4500),
    ('PAPER FASTENER', 10000),
    ('PENGGARIS BESI 30 CM', 7000),
    ('PENGGARIS PLASTIK 20 CM', 3000),
    ('PENGGARIS PLASTIK 30 CM', 4000),
    ('PENGHAPUS PAPAN', 12500),
    ('PENGHAPUS PENSIL', 4000),
    ('PENSIL KAYU 2B', 4500),
    ('PENSIL MEKANIK 0.5 MM', 5000),
    ('PENSIL MEKANIK 2 MM', 6000),
    ('PLONG KERTAS BESAR', 65000),
    ('PLONG KERTAS KECIL', 19000),
    ('RAUTAN PENSIL', 5000),
    ('REFIL PENSIL MEKANIK 0.5 MM', 5000),
    ('REFIL PENSIL MEKANIK 2 MM', 6000),
    ('REFIL SPIDOL PERMANENT BIRU', 11000),
    ('REFIL SPIDOL PERMANENT HITAM', 11000),
    ('REFIL SPIDOL PERMANENT MERAH', 11000),
    ('REFIL SPIDOL WHITEBOARD BIRU', 16000),
    ('REFIL SPIDOL WHITEBOARD HITAM', 16000),
    ('REFIL SPIDOL WHITEBOARD MERAH', 16000),
    ('REFIL STAMPLE BIRU', 8000),
    ('REFIL STAMPLE HITAM', 8000),
    ('REFIL STAMPLE MERAH', 8000),
    ('REFIL STAMPLE UNGU', 8000),
    ('SHEET PROTECTOR F4', 120000),
    ('SPIDOL KECIL BIRU', 1500),
    ('SPIDOL KECIL HITAM', 1500),
    ('SPIDOL KECIL MERAH', 1500),
    ('SPIDOL PERMANENT BIRU', 7000),
    ('SPIDOL PERMANENT HITAM', 7000),
    ('SPIDOL PERMANENT MERAH', 7000),
    ('SPIDOL PERMANENT PUTIH', 16000),
    ('SPIDOL WHITEBOARD BIRU', 8000),
    ('SPIDOL WHITEBOARD HITAM', 8000),
    ('SPIDOL WHITEBOARD MERAH', 8000),
    ('STABILLO BIRU MUDA', 7500),
    ('STABILLO HIJAU', 7500),
    ('STABILLO KUNING', 7500),
    ('STABILLO MERAH MUDA', 7500),
    ('STAPLES BESAR', 75000),
    ('STAPLES KECIL', 20000),
    ('STEMPEL ANGKA 7 DIGIT', 15000),
    ('STEMPEL TANGGAL', 15000),
    ('STICK NOTE 51X39', 7500),
    ('STICK NOTE 76X102', 18000),
    ('STICK NOTE 76X127', 27000),
    ('STICK NOTE 76X51', 9000),
    ('STICK NOTE 76X76', 12500),
    ('STICK NOTE JARI', 12500),
    ('STOFMAP FOLIO', 25000),
    ('TEMPAT PENSIL BESI BULAT', 17500),
    ('TIPEX CAIR', 5000),
    ('TIPEX ROLL', 7500),
    -- Legacy naming aliases (price only; names are NOT changed)
    ('BULPOINT 4 WARNA', 7500),
    ('DISPLAY BOOK (60 SHEET) WARNA HIJAU', 17500),
    ('ISOLASSI BENING 12 MM', 3000),
    ('ISOLASSI BENING 24 MM', 6000),
    ('ISOLASSI BENING 48 MM', 12000),
    ('BUFALLO', 28000),
    ('BUSINES FILE', 2750),
    ('NOTA BESAR 60*120', 60000),
    ('NOTA BESAR 60*120 - 1 PLY', 60000),
    ('ODNER KECIL (MERK TEKA)', 19000),
    ('ODNER BESAR UK.101 (MERK TEKA)', 19000),
    ('ODNER BESAR TIPIS (MERK TEKA)', 19000),
    ('PENSIL MEKANIK 0.5 MM STADLER', 5000),
    ('PENSIL MEKANIK 2 MM STADLER', 6000),
    ('REFIL PENSIL MEKANIK 0.5 MM STADLER', 5000),
    ('REFIL PENSIL MEKANIK 2 MM STADLER', 6000),
    ('SPIDOL PUTIH SNOWMAN', 16000),
    ('STAMPEL TANGGAL', 15000)
)
UPDATE public.stationery_items si
SET
  purchase_unit_price = pl.new_price,
  updated_at = NOW()
FROM price_list pl
WHERE UPPER(TRIM(REGEXP_REPLACE(si.item_name, '\s+', ' ', 'g'))) = pl.norm_name;

-- Merge ONLY purchase_unit_price into portal_settings key 'hrga_atk_material_meta_v1'
WITH updated_entries AS (
  SELECT
    si.item_code,
    si.purchase_unit_price
  FROM public.stationery_items si
  WHERE si.item_code IS NOT NULL
    AND si.purchase_unit_price IS NOT NULL
    AND si.purchase_unit_price > 0
),
merged AS (
  SELECT
    COALESCE(ps.value, '{}'::jsonb) AS existing_meta,
    jsonb_object_agg(
      ue.item_code,
      COALESCE(ps.value -> ue.item_code, '{}'::jsonb) || jsonb_build_object('purchase_unit_price', ue.purchase_unit_price)
    ) AS price_patch
  FROM updated_entries ue
  LEFT JOIN public.portal_settings ps ON ps.key = 'hrga_atk_material_meta_v1'
  GROUP BY ps.value
)
INSERT INTO public.portal_settings (key, value, updated_at)
SELECT 'hrga_atk_material_meta_v1', existing_meta || price_patch, NOW()
FROM merged
ON CONFLICT (key) DO UPDATE
SET value = EXCLUDED.value,
    updated_at = NOW();

COMMIT;
