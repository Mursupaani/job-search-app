\set ON_ERROR_STOP on

CREATE TEMP TABLE uploaded_files_test_results (
    test_name text NOT NULL,
    passed boolean NOT NULL CHECK (passed)
);

DO $$
DECLARE
    owner_a integer;
    owner_b integer;
    file_default_id integer;
    allocated_id integer;
    bad_names text[] := ARRAY[
        '',
        '   ',
        ' leading.pdf',
        'trailing.pdf ',
        E'line\nbreak.pdf',
        'dir/cv.pdf',
        E'dir\\cv.pdf',
        repeat('a', 256)
    ];
    bad_name text;
    count_a integer;
    count_b integer;
BEGIN
    INSERT INTO accounts DEFAULT VALUES RETURNING id INTO owner_a;
    INSERT INTO accounts DEFAULT VALUES RETURNING id INTO owner_b;

    -- Non-existent owner must fail with foreign_key_violation (23503).
    BEGIN
        INSERT INTO uploaded_files (owner_id, purpose, original_filename, byte_size, sha256, ciphertext, iv, tag)
        VALUES (
            0,
            'cv_pdf',
            'missing-owner.pdf',
            4,
            decode(repeat('ab', 32), 'hex'),
            '\x01020304'::bytea,
            decode(repeat('01', 12), 'hex'),
            decode(repeat('02', 16), 'hex')
        );
        RAISE EXCEPTION 'Expected foreign key violation for owner_id = 0';
    EXCEPTION WHEN foreign_key_violation THEN
        INSERT INTO uploaded_files_test_results VALUES ('rejects nonexistent owner with 23503', true);
    END;

    -- Valid insert with default identity.
    INSERT INTO uploaded_files (owner_id, purpose, original_filename, byte_size, sha256, ciphertext, iv, tag)
    VALUES (
        owner_a,
        'cv_pdf',
        'Aino_Esimerkki_CV.pdf',
        8,
        decode(repeat('11', 32), 'hex'),
        '\x0102030405060708'::bytea,
        decode(repeat('01', 12), 'hex'),
        decode(repeat('02', 16), 'hex')
    )
    RETURNING id INTO file_default_id;
    INSERT INTO uploaded_files_test_results VALUES ('accepts valid insert with default identity', file_default_id IS NOT NULL);

    -- Valid insert allocating id via sequence + OVERRIDING SYSTEM VALUE (matches AAD flow).
    SELECT nextval(pg_get_serial_sequence('uploaded_files', 'id'))::int INTO allocated_id;
    INSERT INTO uploaded_files (id, owner_id, purpose, original_filename, byte_size, sha256, ciphertext, iv, tag)
    OVERRIDING SYSTEM VALUE
    VALUES (
        allocated_id,
        owner_b,
        'cv_pdf',
        'Mika_Example_CV.pdf',
        1,
        decode(repeat('22', 32), 'hex'),
        '\x2a'::bytea,
        decode(repeat('03', 12), 'hex'),
        decode(repeat('04', 16), 'hex')
    );
    INSERT INTO uploaded_files_test_results VALUES ('accepts valid insert with sequence-allocated id', allocated_id > file_default_id);

    -- Reject invalid purpose.
    BEGIN
        INSERT INTO uploaded_files (owner_id, purpose, original_filename, byte_size, sha256, ciphertext, iv, tag)
        VALUES (
            owner_a,
            'profile_photo',
            'bad-purpose.png',
            4,
            decode(repeat('aa', 32), 'hex'),
            '\x01020304'::bytea,
            decode(repeat('01', 12), 'hex'),
            decode(repeat('02', 16), 'hex')
        );
        RAISE EXCEPTION 'Expected check violation for invalid purpose';
    EXCEPTION WHEN check_violation THEN
        INSERT INTO uploaded_files_test_results VALUES ('rejects invalid purpose', true);
    END;

    -- Reject invalid original_filename values.
    FOREACH bad_name IN ARRAY bad_names LOOP
        BEGIN
            INSERT INTO uploaded_files (owner_id, purpose, original_filename, byte_size, sha256, ciphertext, iv, tag)
            VALUES (
                owner_a,
                'cv_pdf',
                bad_name,
                4,
                decode(repeat('bb', 32), 'hex'),
                '\x01020304'::bytea,
                decode(repeat('01', 12), 'hex'),
                decode(repeat('02', 16), 'hex')
            );
            RAISE EXCEPTION 'Expected check violation for original_filename: %', bad_name;
        EXCEPTION WHEN check_violation THEN
            NULL;
        END;
    END LOOP;
    INSERT INTO uploaded_files_test_results VALUES ('rejects invalid original_filename variants', true);

    -- Reject byte_size outside 1..20971520.
    BEGIN
        INSERT INTO uploaded_files (owner_id, purpose, original_filename, byte_size, sha256, ciphertext, iv, tag)
        VALUES (
            owner_a, 'cv_pdf', 'zero.pdf', 0,
            decode(repeat('cc', 32), 'hex'), ''::bytea,
            decode(repeat('01', 12), 'hex'), decode(repeat('02', 16), 'hex')
        );
        RAISE EXCEPTION 'Expected check violation for byte_size = 0';
    EXCEPTION WHEN check_violation THEN
        INSERT INTO uploaded_files_test_results VALUES ('rejects byte_size = 0', true);
    END;

    BEGIN
        INSERT INTO uploaded_files (owner_id, purpose, original_filename, byte_size, sha256, ciphertext, iv, tag)
        VALUES (
            owner_a, 'cv_pdf', 'negative.pdf', -1,
            decode(repeat('cc', 32), 'hex'), '\x01'::bytea,
            decode(repeat('01', 12), 'hex'), decode(repeat('02', 16), 'hex')
        );
        RAISE EXCEPTION 'Expected check violation for byte_size = -1';
    EXCEPTION WHEN check_violation THEN
        INSERT INTO uploaded_files_test_results VALUES ('rejects byte_size = -1', true);
    END;

    BEGIN
        INSERT INTO uploaded_files (owner_id, purpose, original_filename, byte_size, sha256, ciphertext, iv, tag)
        VALUES (
            owner_a, 'cv_pdf', 'too-big.pdf', 20971521,
            decode(repeat('cc', 32), 'hex'), '\x01'::bytea,
            decode(repeat('01', 12), 'hex'), decode(repeat('02', 16), 'hex')
        );
        RAISE EXCEPTION 'Expected check violation for byte_size = 20971521';
    EXCEPTION WHEN check_violation THEN
        INSERT INTO uploaded_files_test_results VALUES ('rejects byte_size = 20971521', true);
    END;

    -- Reject ciphertext length mismatch against byte_size.
    BEGIN
        INSERT INTO uploaded_files (owner_id, purpose, original_filename, byte_size, sha256, ciphertext, iv, tag)
        VALUES (
            owner_a, 'cv_pdf', 'mismatch.pdf', 5,
            decode(repeat('dd', 32), 'hex'), '\x01020304'::bytea,
            decode(repeat('01', 12), 'hex'), decode(repeat('02', 16), 'hex')
        );
        RAISE EXCEPTION 'Expected check violation for ciphertext length mismatch';
    EXCEPTION WHEN check_violation THEN
        INSERT INTO uploaded_files_test_results VALUES ('rejects ciphertext length mismatch', true);
    END;

    -- Reject invalid sha256 / iv / tag lengths.
    BEGIN
        INSERT INTO uploaded_files (owner_id, purpose, original_filename, byte_size, sha256, ciphertext, iv, tag)
        VALUES (
            owner_a, 'cv_pdf', 'bad-sha.pdf', 4,
            decode(repeat('ee', 31), 'hex'), '\x01020304'::bytea,
            decode(repeat('01', 12), 'hex'), decode(repeat('02', 16), 'hex')
        );
        RAISE EXCEPTION 'Expected check violation for short sha256';
    EXCEPTION WHEN check_violation THEN
        INSERT INTO uploaded_files_test_results VALUES ('rejects invalid sha256 length', true);
    END;

    BEGIN
        INSERT INTO uploaded_files (owner_id, purpose, original_filename, byte_size, sha256, ciphertext, iv, tag)
        VALUES (
            owner_a, 'cv_pdf', 'bad-iv.pdf', 4,
            decode(repeat('ee', 32), 'hex'), '\x01020304'::bytea,
            decode(repeat('01', 11), 'hex'), decode(repeat('02', 16), 'hex')
        );
        RAISE EXCEPTION 'Expected check violation for short iv';
    EXCEPTION WHEN check_violation THEN
        INSERT INTO uploaded_files_test_results VALUES ('rejects invalid iv length', true);
    END;

    BEGIN
        INSERT INTO uploaded_files (owner_id, purpose, original_filename, byte_size, sha256, ciphertext, iv, tag)
        VALUES (
            owner_a, 'cv_pdf', 'bad-tag.pdf', 4,
            decode(repeat('ee', 32), 'hex'), '\x01020304'::bytea,
            decode(repeat('01', 12), 'hex'), decode(repeat('02', 15), 'hex')
        );
        RAISE EXCEPTION 'Expected check violation for short tag';
    EXCEPTION WHEN check_violation THEN
        INSERT INTO uploaded_files_test_results VALUES ('rejects invalid tag length', true);
    END;

    -- Accept exact 20 MB (20971520 bytes) boundary.
    INSERT INTO uploaded_files (owner_id, purpose, original_filename, byte_size, sha256, ciphertext, iv, tag)
    VALUES (
        owner_a,
        'cv_pdf',
        'max-20mb.pdf',
        20971520,
        decode(repeat('ff', 32), 'hex'),
        convert_to(repeat('x', 20971520), 'UTF8'),
        decode(repeat('05', 12), 'hex'),
        decode(repeat('06', 16), 'hex')
    );
    INSERT INTO uploaded_files_test_results VALUES ('accepts exact 20 MB (20971520 byte) boundary', true);

    SELECT count(*) INTO count_a FROM uploaded_files WHERE owner_id = owner_a;
    SELECT count(*) INTO count_b FROM uploaded_files WHERE owner_id = owner_b;
    INSERT INTO uploaded_files_test_results VALUES ('isolates uploaded_files counts by owner', count_a = 2 AND count_b = 1);
END $$;

SELECT test_name, passed FROM uploaded_files_test_results ORDER BY test_name;
