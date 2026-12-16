#include "openrct2/core/BackgroundWorker.hpp"
#include "openrct2/core/JobPool.h"

#include <cassert>
#include <atomic>
#include <chrono>
#include <thread>

int main()
{
    auto mainThread = std::this_thread::get_id();
    std::atomic_bool executedOnMain{false};
    auto completed = false;
    {
        OpenRCT2::BackgroundWorker worker;
        auto job = worker.addJob([&] {
            executedOnMain.store(std::this_thread::get_id() == mainThread);
            return 42;
        }, [&](int result) {
            assert(result == 42);
            completed = true;
        });
        assert(executedOnMain.load());
        assert(!completed);
        assert(job.isValid());
        worker.dispatchCompleted();
        assert(completed);
        assert(!job.isValid());
        completed = false;
        auto cancelled = worker.addJob([] { return 2; }, [&](int) { completed = true; });
        cancelled.cancel();
        worker.dispatchCompleted();
        assert(!completed);
    }
    executedOnMain.store(false);
    completed = false;
    {
        JobPool pool;
        pool.AddTask([&] { executedOnMain.store(std::this_thread::get_id() == mainThread); }, [&] { completed = true; });
        assert(executedOnMain.load());
        assert(!completed);
        assert(!pool.IsBusy());
        pool.Join();
        assert(completed);
    }
}
