# Student profile photos

Adding a student through the portal requires a JPG or PNG up to 2 MB. Editing a student keeps their existing photo if the replacement field is empty. The application re-encodes uploads as JPEG, keeps each current image in S3, and saves its object key in RDS. The photo appears next to the student's name in the list and on the Edit page. Use sample images for a public HTTP lab portal. Real student photos require authenticated access and HTTPS.

## Create the bucket

1. Open **Amazon S3 → General purpose buckets → Create bucket** in **US East (N. Virginia)**. Enter a unique name such as `yongwen-student-photos-demo-01`.
2. Keep **Bucket owner enforced (ACLs disabled)**, **Block all public access**, and **Amazon S3 managed keys (SSE-S3)**. Click **Create bucket**. The app creates objects with the `student-photos/` prefix when students are saved.
3. Open **IAM → Roles → LabRole → Permissions → Add permissions → Create inline policy → JSON**. Replace `YOUR-BUCKET-NAME` with the bucket name. Choose **Next**, name it `StudentPortalPhotos`, and choose **Create policy**. Confirm that the role in the web instance summary is `LabRole` before applying the policy. If the lab denies the IAM action, ask the lab administrator to grant the three object permissions below on the bucket prefix.

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [{
       "Effect": "Allow",
       "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
       "Resource": "arn:aws:s3:::YOUR-BUCKET-NAME/student-photos/*"
     }]
   }
   ```

## Prepare RDS

Connect as your existing RDS administrator. Check whether `photo_key` already exists.

```sql
SHOW COLUMNS FROM STUDENTS.students LIKE 'photo_key';
```

If it returns no rows, make the one-time change below. Existing students have a `NULL` photo key and can receive a photo from the Edit page.

```sql
USE STUDENTS;
ALTER TABLE students ADD COLUMN photo_key VARCHAR(80) NULL;
```

## Connect the version 3 startup script

Publish the included files to GitHub before launching instances. In **EC2 → Launch templates → YongWenWebTemplate → Actions → Modify template (Create new version)**, use **source version 3**. In **User data**, add these commands after the GitHub clone and UI copy lines. The AWS lab backend is already in `$app`, and the GitHub checkout is in `$ui_dir`.

```bash
cd "$app"
npm install multer@2.5.0 sharp@0.35.6
node "$ui_dir/student-photos/install.cjs" "$app"
```

In the existing `[Service]` section inside the systemd heredoc, add these lines below `Environment=APP_PORT=80`. Substitute the actual bucket name.

```ini
Environment=STUDENT_PHOTO_BUCKET=YOUR-BUCKET-NAME
Environment=STUDENT_PHOTO_REGION=us-east-1
```

Save the new version and select it under **EC2 → Auto Scaling Groups → YongWenWebASG → Details → Launch template → Edit**. Before opening photo uploads to visitors, use the same rollout on all load balancer targets. An older target does not handle the photo form's multipart submissions. When verifying a single new target, open it directly through your approved test connection or use the loopback address for read-only checks.

## Update an existing version 3 target

Use this after publishing the files, creating the bucket, and applying the RDS schema. Run it inside the instance's SSH session. For an older instance with a temporary service, use a replacement from the new launch template.

```bash
read -r -p 'S3 bucket name: ' photo_bucket
if [[ "$photo_bucket" =~ ^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$ ]]; then
  (
    set -e
    app=/home/ubuntu/resources/codebase_partner
    repo=$(mktemp -d)
    git clone --depth 1 --branch main https://github.com/Yw206/student-portal-ui.git "$repo"
    cd "$app"
    sudo -n npm install multer@2.5.0 sharp@0.35.6
    sudo -n node "$repo/student-photos/install.cjs" "$app"
    config_dir=/etc/systemd/system/yongwen-portal.service.d
    sudo -n install -d "$config_dir"
    printf '[Service]\nEnvironment=STUDENT_PHOTO_BUCKET=%s\nEnvironment=STUDENT_PHOTO_REGION=us-east-1\n' "$photo_bucket" \
      | sudo -n tee "$config_dir/40-student-photos.conf" >/dev/null
    sudo -n systemctl daemon-reload
    sudo -n systemctl restart yongwen-portal.service
    sudo -n systemctl is-active yongwen-portal.service
  )
else
  echo 'Enter the S3 bucket name, without s3:// or a folder path.'
fi
```

## Verify the feature

1. Open **Add a new student**, select a sample JPG or PNG, and save. Look for the photo in the student list.
2. Open **Edit**, select a different sample photo, and save. Reload the list and open **Edit** again. Both pages should show the replacement.
3. Edit the student's name with the replacement field empty. The photo should stay the same. Try a PDF or an image above 2 MB to verify the form shows a validation message.
4. In **S3 → your bucket → Objects**, open the `student-photos/` prefix and confirm the current photo was saved. The app tries to remove replaced photos and photos from deleted records after the database change commits. Review any cleanup errors in the app log.
