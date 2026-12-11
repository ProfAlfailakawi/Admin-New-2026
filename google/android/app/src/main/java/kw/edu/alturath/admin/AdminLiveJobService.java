package kw.edu.alturath.admin;

import android.app.job.JobParameters;
import android.app.job.JobService;

/** The periodic re-read of the counts while someone is signed in. */
public class AdminLiveJobService extends JobService {

    @Override
    public boolean onStartJob(JobParameters params) {
        new Thread(() -> {
            AdminLiveNotice.refresh(getApplicationContext());
            jobFinished(params, false);
        }).start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        return false;
    }
}
