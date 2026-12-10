\getenv app_password NIHONGO_DB_PASSWORD
CREATE ROLE nihongoai LOGIN PASSWORD :'app_password';
ALTER DATABASE nihongoai OWNER TO nihongoai;
